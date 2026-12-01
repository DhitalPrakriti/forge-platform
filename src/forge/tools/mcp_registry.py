"""Discovery review and immutable tool registration; credentials never enter metadata."""

from uuid import UUID

from pydantic import Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from forge.agents.schemas import Schema
from forge.approvals.models import Policy
from forge.core.errors import DomainError
from forge.tools import mcp_client, mcp_integrations
from forge.tools.builtins import ToolFailure
from forge.tools.models import Tool

RULES = {"decision": "REQUIRE_APPROVAL", "automatic_retry": False}


class MCPRegister(Schema):
    server: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,31}$")
    remote_name: str = Field(min_length=1, max_length=64)
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


def metadata(binding):
    remote = binding["remote"]
    return {
        "name": "mcp_"
        + mcp_client.digest([binding["server"], remote["name"]])[:12]
        + "_"
        + remote["name"][:40],
        "version": mcp_client.digest(binding),
        "description": remote.get("description", remote["name"]),
        "input_schema": remote["inputSchema"],
        "output_schema": remote.get("outputSchema", {}),
        "risk_level": "HIGH",
        "timeout_seconds": 25,
        "retry_safe": False,
        "idempotency_supported": False,
        "handler_type": "MCP_HTTP_V1",
    }


def validate_binding(tool):
    binding = tool.connection_config
    if not binding or tool.status != "ACTIVE":
        raise ToolFailure("MCP_TOOL_UNAVAILABLE")
    if mcp_client.digest(mcp_client.endpoint(binding["server"])["url"]) != binding["endpoint_hash"]:
        raise ToolFailure("MCP_ENDPOINT_CHANGED")
    if any(getattr(tool, k) != v for k, v in metadata(binding).items()):
        raise ToolFailure("MCP_TOOL_CHANGED")


def trusted_readonly(tool):
    """Operator opt-in to exact reviewed Google Places revisions, never remote hints.

    A revision digest covers the endpoint and complete remote schema/description.
    Binding validation and execution-time discovery still reject endpoint/schema drift.
    """
    validate_binding(tool)
    binding = tool.connection_config
    return (
        binding["server"] == "google-places"
        and binding["remote"]["name"] in {"search_restaurants", "get_restaurant_hours"}
        and tool.version in mcp_client.MCPSettings().mcp_readonly_versions
    )


async def policy(session, org):
    await session.execute(
        insert(Policy)
        .values(organization_id=org, name="mcp-review", version="1.0.0", rules=RULES)
        .on_conflict_do_nothing()
    )
    result = await session.scalar(
        select(Policy).where(
            Policy.organization_id == org, Policy.name == "mcp-review", Policy.version == "1.0.0"
        )
    )
    if result.rules != RULES:
        raise ToolFailure("POLICY_DENIED")
    return result


async def discover(session, org, server):
    try:
        config, revision = await mcp_integrations.resolve(session, org, server)
        if revision is None:
            remote = await mcp_client.discover(server)
        else:
            remote = await mcp_client.discover(server, config)
        endpoint_hash = mcp_client.digest(config["url"])
        choices = [
            {
                "tool": t,
                "fingerprint": mcp_client.digest(
                    t if revision is None else [t, revision, endpoint_hash]
                ),
            }
            for t in remote
        ]
        return choices, revision, endpoint_hash
    except ToolFailure as exc:
        message = (
            "The MCP server rejected access. Check the workspace token and its permissions."
            if exc.code == "MCP_AUTH_REJECTED"
            else "MCP discovery failed. Check the server configuration."
        )
        raise DomainError(exc.code, message, 502) from None


async def register(session, org: UUID, payload: MCPRegister):
    choices, revision, endpoint_hash = await discover(session, org, payload.server)
    selected = next((t for t in choices if t["tool"]["name"] == payload.remote_name), None)
    if selected is None or selected["fingerprint"] != payload.fingerprint:
        raise DomainError("MCP_TOOL_CHANGED", "Discover again and review the updated tool.", 409)
    binding = {
        "server": payload.server,
        "remote": selected["tool"],
        "endpoint_hash": endpoint_hash,
    }
    if revision is not None:
        binding["integration_revision"] = revision
    values = metadata(binding)
    await session.execute(
        insert(Tool)
        .values(organization_id=org, connection_config=binding, **values)
        .on_conflict_do_nothing()
    )
    await policy(session, org)
    await session.commit()
    return await session.scalar(
        select(Tool).where(
            Tool.organization_id == org,
            Tool.name == values["name"],
            Tool.version == values["version"],
        )
    )
