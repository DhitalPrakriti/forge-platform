from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request
from pydantic import StringConstraints
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from forge.agents.models import Agent, AgentVersion
from forge.agents.publication import Publication
from forge.agents.schemas import Schema
from forge.agents.service import RegistryService
from forge.api.reviewer_sessions import Store, require_origin
from forge.api.runs import Adapter, Service
from forge.api.workspace_auth import Scope
from forge.core.errors import DomainError
from forge.runtime.models import Run
from forge.runtime.schemas import RunCreate, RunInput

router = APIRouter(tags=["customer chat"])


class PublishInput(Schema):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class ChatInput(Schema):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


def require_chat(request: Request):
    settings = request.app.state.settings
    if not settings.public_chat_enabled or not settings.requires_workspace_auth:
        raise DomainError("CHAT_DISABLED", "Customer chat is disabled.", 404)


ChatEnabled = Depends(require_chat)


@router.get("/agent-versions/{version_id}/publication")
async def publication_status(version_id: UUID, scope: Scope, service: Service, request: Request):
    await RegistryService(service.session).version(scope, version_id)
    enabled = request.app.state.settings.public_chat_enabled
    enabled = enabled and request.app.state.settings.requires_workspace_auth
    row = await service.session.scalar(
        select(Publication).where(Publication.agent_version_id == version_id)
    )
    return {
        "enabled": enabled,
        "publication_id": row.id if row and row.active else None,
    }


@router.post("/agent-versions/{version_id}/publication", dependencies=[ChatEnabled])
async def publish(version_id: UUID, payload: PublishInput, scope: Scope, service: Service):
    row = await service.repository.version(scope, version_id)
    if not row:
        raise DomainError("VERSION_NOT_FOUND", "Version not found.", 404)
    version, agent_status = row
    if agent_status != "ACTIVE" or version.lifecycle_status not in {"DRAFT", "STAGING"}:
        raise DomainError("VERSION_NOT_RUNNABLE", "Use an active agent version.", 409)
    if version.tool_version_ids or version.knowledge_document_ids or version.fallback_models:
        raise DomainError(
            "CHAT_VERSION_UNSUPPORTED",
            "Publish a version with public instructions and no tools or fallbacks.",
            409,
        )
    result = await service.session.execute(
        insert(Publication)
        .values(id=uuid4(), agent_version_id=version_id, title=payload.title)
        .on_conflict_do_update(
            index_elements=[Publication.agent_version_id],
            set_={"title": payload.title, "active": True},
        )
        .returning(Publication.id)
    )
    publication_id = result.scalar_one()
    await service.session.commit()
    return {"publication_id": publication_id}


@router.delete("/agent-versions/{version_id}/publication", dependencies=[ChatEnabled])
async def unpublish(version_id: UUID, scope: Scope, service: Service):
    await RegistryService(service.session).version(scope, version_id, lock=True)
    row = await service.session.scalar(
        select(Publication).where(Publication.agent_version_id == version_id)
    )
    if row:
        row.active = False
        await service.session.commit()
    return {"publication_id": None}


async def live_publication(service: Service, publication_id: UUID):
    row = (
        await service.session.execute(
            select(Publication, Agent.organization_id)
            .join(AgentVersion, AgentVersion.id == Publication.agent_version_id)
            .join(Agent, Agent.id == AgentVersion.agent_id)
            .where(
                Publication.id == publication_id,
                Publication.active.is_(True),
                Agent.status == "ACTIVE",
                AgentVersion.lifecycle_status.in_(("DRAFT", "STAGING")),
            )
        )
    ).first()
    if row is None:
        raise DomainError("CHAT_NOT_FOUND", "This chat is unavailable.", 404)
    return row


@router.get("/public/chat/{publication_id}", dependencies=[ChatEnabled])
async def chat_info(publication_id: UUID, service: Service):
    publication, _ = await live_publication(service, publication_id)
    return {"title": publication.title}


@router.post("/public/chat/{publication_id}", status_code=202, dependencies=[ChatEnabled])
async def submit_chat(
    publication_id: UUID,
    payload: ChatInput,
    request: Request,
    redis: Store,
    service: Service,
    adapter: Adapter,
):
    require_origin(request)
    publication, org = await live_publication(service, publication_id)
    limit_script = """
    if tonumber(redis.call('GET', KEYS[1]) or '0') >= 60
       or tonumber(redis.call('GET', KEYS[2]) or '0') >= 20 then return 0 end
    for _, key in ipairs(KEYS) do
        if redis.call('INCR', key) == 1 then redis.call('EXPIRE', key, 3600) end
    end
    return 1
    """
    if not await redis.eval(
        limit_script, 2, "forge:chat:global", f"forge:chat:publication:{publication_id}"
    ):
        raise DomainError("CHAT_RATE_LIMITED", "Chat is busy. Try again later.", 429)
    settings = request.app.state.settings
    caps = {
        "execution_mode": "queued",
        "model_max_output_tokens": min(settings.model_max_output_tokens, 256),
        "model_max_attempts": 1,
    }
    run, _ = await service.execute(
        org,
        RunCreate(
            agent_version_id=publication.agent_version_id,
            input=RunInput(message=payload.message),
        ),
        f"public:{publication_id}:{uuid4()}",
        adapter,
        settings.model_copy(update=caps),
    )
    return {"receipt": run.id}


@router.get("/public/chat/{publication_id}/{receipt}", dependencies=[ChatEnabled])
async def chat_result(publication_id: UUID, receipt: UUID, service: Service):
    publication, org = await live_publication(service, publication_id)
    run = await service.session.scalar(
        select(Run).where(
            Run.id == receipt,
            Run.organization_id == org,
            Run.agent_version_id == publication.agent_version_id,
            Run.idempotency_key.startswith(f"public:{publication_id}:"),
        )
    )
    if not run:
        raise DomainError("CHAT_NOT_FOUND", "Chat message not found.", 404)
    if run.status == "COMPLETED":
        return {"status": "completed", "reply": (run.output or {}).get("message", "")}
    if run.status in {"CREATED", "QUEUED", "RUNNING", "RETRYING"}:
        return {"status": "pending"}
    return {"status": "failed"}
