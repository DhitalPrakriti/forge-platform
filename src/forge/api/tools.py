from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from forge.api.registry import Limit, Offset
from forge.api.workspace_auth import Scope
from forge.core.errors import DomainError
from forge.db.session import get_session
from forge.runtime.service import RunService
from forge.tools import mcp_client, mcp_integrations, mcp_registry
from forge.tools.builtins import ToolFailure
from forge.tools.mcp_registry import MCPRegister
from forge.tools.models import MCPIntegration
from forge.tools.registry import ToolRegistry
from forge.tools.repository import ToolRepository
from forge.tools.schemas import ToolCallRead, ToolPatch, ToolRead, ToolRegister

router = APIRouter(tags=["tools"])
Session = Annotated[AsyncSession, Depends(get_session)]


@router.post("/tools", response_model=ToolRead, status_code=201)
async def register_tool(payload: ToolRegister, scope: Scope, session: Session, response: Response):
    tool, created = await ToolRegistry(session).register(scope, payload)
    response.status_code = 201 if created else 200
    return tool


@router.get("/tools", response_model=list[ToolRead])
async def list_tools(scope: Scope, session: Session, limit: Limit = 50, offset: Offset = 0):
    return await ToolRegistry(session).tools(scope, limit, offset)


@router.get("/tools/{tool_id}", response_model=ToolRead)
async def get_tool(tool_id: UUID, scope: Scope, session: Session):
    return await ToolRegistry(session).get(scope, tool_id)


@router.patch("/tools/{tool_id}", response_model=ToolRead)
async def patch_tool(tool_id: UUID, payload: ToolPatch, scope: Scope, session: Session):
    return await ToolRegistry(session).patch(scope, tool_id, payload)


@router.get("/runs/{run_id}/tool-calls", response_model=list[ToolCallRead])
async def tool_calls(
    run_id: UUID, scope: Scope, session: Session, limit: Limit = 50, offset: Offset = 0
):
    await RunService(session).get(scope, run_id)
    return await ToolRepository(session).calls(run_id, limit, offset)


@router.get("/mcp/servers")
async def mcp_servers(scope: Scope, session: Session):
    await ToolRegistry(session).organization(scope)
    configured = {
        row.server: row
        for row in await session.scalars(
            select(MCPIntegration).where(MCPIntegration.organization_id == scope)
        )
    }
    return [
        {
            "name": name,
            "label": config.get("label", name),
            "token_label": config.get("token_label", "Integration token"),
            "workspace_managed": config.get("workspace_managed", False),
            "requires_token": config.get("requires_token", False),
            "connected": not config.get("workspace_managed") or name in configured,
        }
        for name, config in mcp_client.servers().items()
    ]


@router.post("/mcp/integrations/{server}")
async def configure_integration(
    server: str,
    payload: mcp_integrations.IntegrationInput,
    request: Request,
    scope: Scope,
    session: Session,
):
    await ToolRegistry(session).organization(scope)
    if not request.app.state.settings.requires_workspace_auth:
        raise DomainError("MCP_WORKSPACE_AUTH_REQUIRED", "Enable workspace authentication.", 403)
    try:
        await mcp_integrations.configure(session, scope, server, payload.token)
    except ToolFailure as exc:
        raise DomainError(
            exc.code, "Check the integration configuration and credential.", 409
        ) from None
    return {"connected": True}


@router.delete("/mcp/integrations/{server}")
async def disconnect_integration(server: str, request: Request, scope: Scope, session: Session):
    if not request.app.state.settings.requires_workspace_auth:
        raise DomainError("MCP_WORKSPACE_AUTH_REQUIRED", "Enable workspace authentication.", 403)
    integration = await session.get(MCPIntegration, (scope, server))
    if integration is not None:
        await session.delete(integration)
        await session.commit()
    return {"connected": False}


@router.get("/mcp/servers/{server}/tools")
async def discover_mcp(server: str, scope: Scope, session: Session):
    await ToolRegistry(session).organization(scope)
    choices, _, _ = await mcp_registry.discover(session, scope, server)
    return choices


@router.post("/mcp/tools", response_model=ToolRead, status_code=201)
async def register_mcp(payload: MCPRegister, scope: Scope, session: Session):
    await ToolRegistry(session).organization(scope)
    return await mcp_registry.register(session, scope, payload)
