"""Resolve workspace credentials only for explicitly approved MCP templates."""

from uuid import uuid4

from cryptography.fernet import Fernet, InvalidToken
from pydantic import Field, SecretStr
from sqlalchemy.dialects.postgresql import insert

from forge.agents.schemas import Schema
from forge.core.config import Settings
from forge.tools.builtins import ToolFailure
from forge.tools.mcp_client import MCPSettings, digest, endpoint
from forge.tools.models import MCPIntegration


class IntegrationInput(Schema):
    token: SecretStr | None = Field(default=None, min_length=8, max_length=4096)


def cipher():
    key = MCPSettings().mcp_encryption_key
    try:
        return Fernet(key.get_secret_value().encode() if key else b"")
    except (ValueError, TypeError):
        raise ToolFailure("MCP_ENCRYPTION_UNAVAILABLE") from None


async def configure(session, org, server, token):
    config = endpoint(server)
    if not config.get("workspace_managed"):
        raise ToolFailure("MCP_INTEGRATION_NOT_MANAGED")
    if not Settings().requires_workspace_auth:
        raise ToolFailure("MCP_WORKSPACE_AUTH_REQUIRED")
    if token is not None and not config["url"].startswith("https://"):
        raise ToolFailure("MCP_CREDENTIAL_REQUIRES_HTTPS")
    if config.get("requires_token") and token is None:
        raise ToolFailure("MCP_CREDENTIAL_REQUIRED")
    encrypted = None
    if token:
        value = token.get_secret_value()
        if not value.isascii() or any(not 33 <= ord(character) <= 126 for character in value):
            raise ToolFailure("MCP_CREDENTIAL_INVALID")
        encrypted = cipher().encrypt(value.encode()).decode()
    values = {"revision": uuid4(), "encrypted_token": encrypted}
    await session.execute(
        insert(MCPIntegration)
        .values(organization_id=org, server=server, **values)
        .on_conflict_do_update(index_elements=["organization_id", "server"], set_=values)
    )
    await session.commit()


async def resolve(session, org, server):
    config = endpoint(server)
    if not config.get("workspace_managed"):
        return config, None
    if not Settings().requires_workspace_auth:
        raise ToolFailure("MCP_WORKSPACE_AUTH_REQUIRED")
    row = await session.get(MCPIntegration, (org, server), populate_existing=True)
    if row is None:
        raise ToolFailure("MCP_INTEGRATION_DISCONNECTED")
    if config.get("requires_token") and row.encrypted_token is None:
        raise ToolFailure("MCP_CREDENTIAL_REQUIRED")
    token = None
    if row.encrypted_token:
        if not config["url"].startswith("https://"):
            raise ToolFailure("MCP_CREDENTIAL_REQUIRES_HTTPS")
        try:
            token = cipher().decrypt(row.encrypted_token.encode()).decode()
        except InvalidToken:
            raise ToolFailure("MCP_ENCRYPTION_UNAVAILABLE") from None
    return {"url": config["url"], "token": token}, str(row.revision)


async def execution_config(session, tool):
    binding = tool.connection_config
    config, revision = await resolve(session, tool.organization_id, binding["server"])
    if revision != binding.get("integration_revision"):
        raise ToolFailure("MCP_INTEGRATION_CHANGED")
    if digest(config["url"]) != binding["endpoint_hash"]:
        raise ToolFailure("MCP_ENDPOINT_CHANGED")
    return config if revision is not None else None
