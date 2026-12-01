import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from forge.core.errors import DomainError
from forge.durability.service import DurabilityService


@pytest.mark.parametrize("unsafe", [False, True])
def test_cancelled_retry_preserves_side_effect_guard(unsafe):
    async def check():
        session = SimpleNamespace(scalar=AsyncMock(return_value=uuid4() if unsafe else None))
        service = DurabilityService(session)
        run = SimpleNamespace(
            id=uuid4(),
            status="CANCELLED",
            agent_version_id=uuid4(),
            input={"message": "Check restaurant hours"},
            execution_config={},
        )
        service.runs = SimpleNamespace(
            get=AsyncMock(return_value=run), execute=AsyncMock(return_value="new-run")
        )
        if unsafe:
            with pytest.raises(DomainError):
                await service.retry(uuid4(), run.id, "key", None, None)
            service.runs.execute.assert_not_awaited()
        else:
            assert await service.retry(uuid4(), run.id, "key", None, None) == "new-run"
            assert service.runs.execute.call_args.kwargs["retry_of"] == run.id

    asyncio.run(check())
