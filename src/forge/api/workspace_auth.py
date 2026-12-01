from typing import Annotated
from uuid import UUID

from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from forge.api.reviewer_sessions import COOKIE, Store, identity, require_origin
from forge.core.errors import DomainError
from forge.db.session import get_session


async def organization_scope(
    request: Request,
    session: Annotated[AsyncSession, Depends(get_session)],
    redis: Store,
    organization_id: Annotated[UUID | None, Header(alias="X-Organization-ID")] = None,
) -> UUID:
    if not request.app.state.settings.requires_workspace_auth:
        if organization_id is None:
            raise DomainError("VALIDATION_ERROR", "Select a workspace.", 422)
        return organization_id

    if organization_id is None or not request.cookies.get(COOKIE):
        raise DomainError("WORKSPACE_SIGN_IN_REQUIRED", "Sign in to access this workspace.", 401)
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        require_origin(request)
    if await identity(request, redis, organization_id, session) is not None:
        return organization_id

    raise DomainError("WORKSPACE_SIGN_IN_REQUIRED", "Sign in to access this workspace.", 401)


Scope = Annotated[UUID, Depends(organization_scope)]


def require_workspace_provisioning(request: Request) -> None:
    if request.app.state.settings.requires_workspace_auth:
        raise DomainError(
            "WORKSPACE_PROVISIONING_REQUIRED",
            "Ask the platform operator to provision a workspace.",
            403,
        )
