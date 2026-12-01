"""Workspace-scoped local reviewer sessions; not general console authentication."""

import asyncio
import hashlib
import json
import secrets
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import Field, SecretStr
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from forge.agents.models import Organization
from forge.agents.schemas import OrganizationRead, Schema, Slug
from forge.core.errors import DomainError
from forge.db.session import get_session
from forge.reviewers.models import ReviewerAccount, ReviewerInvitation

COOKIE = "forge_reviewer_session"
TTL = 8 * 60 * 60
DUMMY_PASSWORD_HASH = f"scrypt${'0' * 32}${'0' * 128}"
router = APIRouter(tags=["reviewer sessions"])
ReviewerWorkspace = Annotated[UUID, Header(alias="X-Organization-ID")]


class Login(Schema):
    username: str = Field(min_length=1, max_length=80)
    password: SecretStr = Field(min_length=1, max_length=128)


class WorkspaceLogin(Login):
    workspace: Slug


def password_hash(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode(), salt=bytes.fromhex(salt), n=32768, r=8, p=1, maxmem=64 * 1024 * 1024
    ).hex()
    return f"scrypt${salt}${derived}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, salt, _ = encoded.split("$")
        return algorithm == "scrypt" and secrets.compare_digest(
            password_hash(password, salt), encoded
        )
    except (ValueError, TypeError):
        return False


def configured(settings):
    return bool(
        settings.reviewer_password_hash
        and settings.approval_reviewer_id
        and settings.reviewer_organization_id
    )


def fingerprint(account):
    return hashlib.sha256(
        json.dumps(
            [
                account.password_hash,
                account.username,
                str(account.id),
                str(account.organization_id),
            ]
        ).encode()
    ).hexdigest()


Session = Annotated[AsyncSession, Depends(get_session)]


async def account_for(session, settings, org):
    account = await session.scalar(
        select(ReviewerAccount).where(ReviewerAccount.organization_id == org)
    )
    if account is not None:
        return account
    # Existing local accounts keep working until a browser invitation is accepted.
    if configured(settings) and org == settings.reviewer_organization_id:
        return ReviewerAccount(
            id=settings.approval_reviewer_id,
            organization_id=org,
            username=settings.reviewer_username,
            password_hash=settings.reviewer_password_hash.get_secret_value(),
        )
    return None


def session_key(token):
    return "forge:reviewer:session:" + hashlib.sha256(token.encode()).hexdigest()


def require_origin(request: Request):
    if request.headers.get("origin") not in request.app.state.settings.reviewer_origins:
        raise DomainError("ORIGIN_REJECTED", "Sign in and review through the console.", 403)


async def store(request: Request):
    async with Redis.from_url(request.app.state.settings.redis_url.get_secret_value()) as redis:
        yield redis


Store = Annotated[Redis, Depends(store)]


async def identity(request: Request, redis, org: UUID, session):
    settings = request.app.state.settings
    token = request.cookies.get(COOKIE)
    if not token or len(token) > 128:
        return None
    raw = await redis.get(session_key(token))
    if not raw:
        return None
    saved = json.loads(raw)
    if str(org) != saved.get("organization_id"):
        return None
    account = await account_for(session, settings, org)
    if account is None or saved.get("fingerprint") != fingerprint(account):
        return None
    return account.id


@router.get("/workspace/access")
async def workspace_access(request: Request):
    return {"sign_in_required": request.app.state.settings.requires_workspace_auth}


@router.get("/reviewer/session")
async def status(
    request: Request, response: Response, scope: ReviewerWorkspace, redis: Store, session: Session
):
    response.headers["Cache-Control"] = "no-store"
    settings = request.app.state.settings
    account = await account_for(session, settings, scope)
    reviewer = await identity(request, redis, scope, session)
    return {
        "configured": account is not None,
        "signed_in": reviewer is not None,
        "username": account.username if reviewer else None,
    }


async def throttle(redis, username):
    # Shared, atomic throttle across API instances. Fail closed if Redis is unavailable.
    bucket = hashlib.sha256(username.casefold().encode()).hexdigest()
    script = (
        "local n=redis.call('INCR',KEYS[1]); "
        "if n==1 then redis.call('EXPIRE',KEYS[1],300) end; return n"
    )
    for key, limit in [("forge:reviewer:login:global", 30), ("forge:reviewer:login:" + bucket, 5)]:
        if await redis.eval(script, 1, key) > limit:
            raise DomainError(
                "LOGIN_RATE_LIMITED", "Too many attempts. Try again in five minutes.", 429
            )


@router.post("/reviewer/session")
async def login(
    payload: Login,
    request: Request,
    response: Response,
    scope: ReviewerWorkspace,
    redis: Store,
    session: Session,
):
    require_origin(request)
    settings = request.app.state.settings
    account = await account_for(session, settings, scope)
    if account is None:
        raise DomainError(
            "REVIEWER_NOT_CONFIGURED",
            "Use a private reviewer setup invitation to create your account.",
            503,
        )
    await throttle(redis, payload.username)
    valid = await asyncio.to_thread(
        verify_password,
        payload.password.get_secret_value(),
        account.password_hash,
    )
    if not valid or payload.username != account.username or scope != account.organization_id:
        raise DomainError("REVIEWER_UNAUTHORIZED", "Invalid sign-in or workspace.", 401)
    await start_session(request, response, redis, account)
    return {"signed_in": True, "username": account.username}


@router.post("/workspace/session", response_model=OrganizationRead)
async def workspace_login(
    payload: WorkspaceLogin, request: Request, response: Response, redis: Store, session: Session
):
    require_origin(request)
    await throttle(redis, f"workspace:{payload.workspace}:{payload.username}")
    org = await session.scalar(select(Organization).where(Organization.slug == payload.workspace))
    settings = request.app.state.settings
    account = await account_for(session, settings, org.id) if org is not None else None
    valid = await asyncio.to_thread(
        verify_password,
        payload.password.get_secret_value(),
        account.password_hash if account is not None else DUMMY_PASSWORD_HASH,
    )
    if account is None or not valid or payload.username != account.username:
        raise DomainError("REVIEWER_UNAUTHORIZED", "Invalid workspace, username, or password.", 401)
    await start_session(request, response, redis, account)
    return org


async def start_session(request, response, redis, account):
    old = request.cookies.get(COOKIE)
    if old:
        await redis.delete(session_key(old))
    token = secrets.token_urlsafe(32)
    await redis.set(
        session_key(token),
        json.dumps(
            {"organization_id": str(account.organization_id), "fingerprint": fingerprint(account)}
        ),
        ex=TTL,
    )
    response.set_cookie(
        COOKIE,
        token,
        max_age=TTL,
        httponly=True,
        samesite="strict",
        path="/",
        secure=request.app.state.settings.environment == "production",
    )
    response.headers["Cache-Control"] = "no-store"


@router.delete("/reviewer/session")
async def logout(request: Request, response: Response, redis: Store):
    require_origin(request)
    token = request.cookies.get(COOKIE)
    if token:
        await redis.delete(session_key(token))
    response.delete_cookie(
        COOKIE,
        path="/",
        httponly=True,
        samesite="strict",
        secure=request.app.state.settings.environment == "production",
    )
    response.headers["Cache-Control"] = "no-store"
    return {"signed_in": False}


class InvitationInput(Schema):
    invitation: SecretStr = Field(min_length=32, max_length=128)


class AccountInput(InvitationInput):
    username: str = Field(pattern=r"^[a-zA-Z0-9_.-]{1,80}$")
    password: SecretStr = Field(min_length=12, max_length=128)


async def valid_invitation(session, token, *, lock=False):
    query = select(ReviewerInvitation).where(
        ReviewerInvitation.token_hash == hashlib.sha256(token.encode()).hexdigest()
    )
    invitation = await session.scalar(query.with_for_update() if lock else query)
    if (
        invitation is None
        or invitation.used_at is not None
        or invitation.expires_at <= datetime.now(UTC)
    ):
        raise DomainError(
            "INVITATION_INVALID", "This setup invitation is invalid, expired, or already used.", 403
        )
    existing = await session.scalar(
        select(ReviewerAccount.id).where(
            ReviewerAccount.organization_id == invitation.organization_id
        )
    )
    if existing is not None:
        raise DomainError(
            "REVIEWER_EXISTS",
            "This workspace already has a reviewer account. Sign in instead.",
            409,
        )
    return invitation


@router.post("/reviewer/invitation")
async def invitation_details(
    payload: InvitationInput, request: Request, response: Response, redis: Store, session: Session
):
    require_origin(request)
    await throttle(redis, "invitation:" + payload.invitation.get_secret_value())
    invitation = await valid_invitation(session, payload.invitation.get_secret_value())
    org = await session.get(Organization, invitation.organization_id)
    response.headers["Cache-Control"] = "no-store"
    return {
        "organization_id": str(org.id),
        "organization_name": org.name,
        "expires_at": invitation.expires_at,
    }


@router.post("/reviewer/account", status_code=201)
async def create_account(
    payload: AccountInput, request: Request, response: Response, redis: Store, session: Session
):
    require_origin(request)
    await throttle(redis, "enroll:" + payload.invitation.get_secret_value())
    invitation = await valid_invitation(session, payload.invitation.get_secret_value(), lock=True)
    encoded = await asyncio.to_thread(password_hash, payload.password.get_secret_value())
    session.add(
        ReviewerAccount(
            id=invitation.reviewer_id,
            organization_id=invitation.organization_id,
            username=payload.username,
            password_hash=encoded,
        )
    )
    invitation.used_at = datetime.now(UTC)
    organization_id = invitation.organization_id
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise DomainError(
            "REVIEWER_EXISTS", "A reviewer account already exists. Sign in instead.", 409
        ) from None
    response.headers["Cache-Control"] = "no-store"
    return {"organization_id": str(organization_id), "username": payload.username}
