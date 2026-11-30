import asyncio
from uuid import uuid4

import pytest
from cryptography.fernet import Fernet
from pydantic import SecretStr
from test_runtime_postgres import database_url as runtime_database_url

from forge.agents.models import Organization
from forge.core.config import Settings
from forge.db.session import Database
from forge.tools.builtins import ToolFailure
from forge.tools.mcp_integrations import configure, resolve
from forge.tools.models import MCPIntegration

database_url = runtime_database_url
pytestmark = pytest.mark.integration


def test_managed_token_is_encrypted_and_scoped(database_url, monkeypatch):
    monkeypatch.setenv("FORGE_WORKSPACE_AUTH_REQUIRED", "true")
    monkeypatch.setenv("FORGE_DATABASE_URL", database_url)
    monkeypatch.setenv("FORGE_MCP_SERVERS", "{}")
    monkeypatch.setenv(
        "FORGE_MCP_WORKSPACE_TEMPLATES",
        '{"helpdesk":{"url":"https://helpdesk.example/mcp","requires_token":true}}',
    )
    monkeypatch.setenv("FORGE_MCP_ENCRYPTION_KEY", Fernet.generate_key().decode())
    token = "disposable-helpdesk-token"

    async def run():
        database = Database(Settings(_env_file=None, database_url=database_url))
        try:
            async with database.sessions() as session:
                org = Organization(id=uuid4(), name="Help desk", slug=uuid4().hex)
                session.add(org)
                await session.commit()

                await configure(session, org.id, "helpdesk", SecretStr(token))
                row = await session.get(MCPIntegration, (org.id, "helpdesk"))
                assert row.encrypted_token and token not in row.encrypted_token
                endpoint, initial_revision = await resolve(session, org.id, "helpdesk")
                assert endpoint["token"] == token
                with pytest.raises(ToolFailure) as disconnected:
                    await resolve(session, uuid4(), "helpdesk")
                assert disconnected.value.code == "MCP_INTEGRATION_DISCONNECTED"

                await configure(session, org.id, "helpdesk", SecretStr("replacement"))
                endpoint, revision = await resolve(session, org.id, "helpdesk")
                assert endpoint["token"] == "replacement"
                assert revision != initial_revision
        finally:
            await database.close()

    asyncio.run(run())
