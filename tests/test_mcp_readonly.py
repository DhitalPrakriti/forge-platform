import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest

from forge.tools import mcp_client, mcp_registry
from forge.tools.hub import ToolHub
from forge.tools.models import Tool


@pytest.mark.parametrize("mode", ["trusted", "default", "unlisted", "other_tool", "pending"])
def test_readonly_policy_executes_only_pinned_new_requests(monkeypatch, mode):
    monkeypatch.setenv("FORGE_MCP_SERVERS", '{"google-places":{"url":"http://localhost:8042/mcp"}}')
    binding = {
        "server": "google-places",
        "endpoint_hash": mcp_client.digest("http://localhost:8042/mcp"),
        "remote": {
            "name": "book_table" if mode == "other_tool" else "search_restaurants",
            "inputSchema": {"type": "object"},
        },
    }
    tool = Tool(
        id=uuid4(), status="ACTIVE", connection_config=binding, **mcp_registry.metadata(binding)
    )
    versions = [] if mode == "default" else ["different"] if mode == "unlisted" else [tool.version]
    monkeypatch.setenv("FORGE_MCP_READONLY_VERSIONS", json.dumps(versions))

    @asynccontextmanager
    async def nested():
        yield

    async def check():
        approval = SimpleNamespace(status="PENDING") if mode == "pending" else None
        session = SimpleNamespace(
            add=Mock(),
            commit=AsyncMock(),
            flush=AsyncMock(),
            scalar=AsyncMock(return_value=approval),
            begin_nested=nested,
        )
        hub = ToolHub(session)
        hub.repository = SimpleNamespace(
            call=AsyncMock(return_value=None), tool=AsyncMock(return_value=tool)
        )
        monkeypatch.setattr(
            mcp_registry, "policy", AsyncMock(return_value=SimpleNamespace(id=uuid4()))
        )
        execute = AsyncMock(return_value={"restaurants": []})
        monkeypatch.setattr(mcp_client, "execute", execute)
        run = SimpleNamespace(
            id=uuid4(),
            organization_id=uuid4(),
            status="WAITING_FOR_TOOL",
            state_version=0,
            tool_calls_count=0,
            started_at=datetime.now(UTC),
            execution_config={"max_runtime_seconds": 600},
        )
        call = await hub.execute(run, uuid4(), 0, {"name": tool.name, "arguments": {}}, [tool], 30)
        if mode == "trusted":
            assert (call.status, call.decision) == ("COMPLETED", "ALLOW")
            execute.assert_awaited_once()
            assert any(
                getattr(args.args[0], "event_type", None) == "TOOL_POLICY_ALLOWED"
                for args in session.add.call_args_list
            )
        else:
            execute.assert_not_awaited()
            assert call.status == ("DENIED" if mode == "pending" else "WAITING_FOR_APPROVAL")

    asyncio.run(check())


def test_changed_endpoint_cannot_use_trusted_revision(monkeypatch):
    monkeypatch.setenv("FORGE_MCP_SERVERS", '{"google-places":{"url":"http://localhost:9999/mcp"}}')
    binding = {
        "server": "google-places",
        "endpoint_hash": mcp_client.digest("http://localhost:8042/mcp"),
        "remote": {"name": "search_restaurants", "inputSchema": {"type": "object"}},
    }
    tool = Tool(status="ACTIVE", connection_config=binding, **mcp_registry.metadata(binding))
    monkeypatch.setenv("FORGE_MCP_READONLY_VERSIONS", json.dumps([tool.version]))
    with pytest.raises(Exception, match="MCP_ENDPOINT_CHANGED"):
        mcp_registry.trusted_readonly(tool)
