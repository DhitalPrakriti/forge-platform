import json
from datetime import UTC, datetime
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr

from forge.agents.models import Organization
from forge.api import reviewer_sessions as auth
from forge.api.approvals import Reviewer
from forge.api.workspace_auth import Scope
from forge.core.config import Settings
from forge.core.errors import install_error_handlers
from forge.db.session import get_session


class MemoryRedis:
    def __init__(self):
        self.data = {}
        self.attempts = {}
        self.ttls = {}

    async def get(self, key):
        return self.data.get(key)

    async def set(self, key, value, ex):
        self.data[key] = value
        self.ttls[key] = ex

    async def delete(self, key):
        self.data.pop(key, None)

    async def eval(self, script, count, key):
        self.attempts[key] = self.attempts.get(key, 0) + 1
        return self.attempts[key]


@pytest.fixture
def setup():
    org = uuid4()
    settings = Settings(
        _env_file=None,
        database_url="postgresql+asyncpg://u:p@localhost/test",
        reviewer_password_hash=auth.password_hash("correct-test-password"),
        reviewer_organization_id=org,
        approval_reviewer_id=uuid4(),
    )
    app = FastAPI()
    app.state.settings = settings
    install_error_handlers(app)
    app.include_router(auth.router)
    redis = MemoryRedis()
    app.dependency_overrides[auth.store] = lambda: redis
    session = AsyncMock()
    session.scalar.return_value = None
    app.dependency_overrides[get_session] = lambda: session

    @app.post("/protected-review")
    async def protected_review(reviewer: Reviewer):
        return {"reviewer": str(reviewer)}

    @app.api_route("/workspace-data", methods=["GET", "POST"])
    async def workspace_data(scope: Scope):
        return {"organization_id": str(scope)}

    with TestClient(app) as client:
        client.headers.update({"X-Organization-ID": str(org), "Origin": "http://localhost:3000"})
        yield client, settings, redis


def sign_in(client, password="correct-test-password"):
    return client.post("/reviewer/session", json={"username": "reviewer", "password": password})


def test_login_cookie_identity_workspace_and_logout(setup):
    client, settings, redis = setup
    assert not client.get("/reviewer/session").json()["signed_in"]
    response = sign_in(client)
    assert response.status_code == 200
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=strict" in cookie and "Max-Age=28800" in cookie
    token = client.cookies.get(auth.COOKIE)
    assert token not in json.dumps(redis.data)
    assert client.get("/reviewer/session").json()["signed_in"]
    assert client.post("/protected-review").json()["reviewer"] == str(settings.approval_reviewer_id)
    assert (
        client.post("/protected-review", headers={"X-Organization-ID": str(uuid4())}).status_code
        == 401
    )
    assert client.delete("/reviewer/session").status_code == 200
    assert not redis.data
    assert not client.get("/reviewer/session").json()["signed_in"]
    assert client.post("/protected-review").status_code in {401, 503}


def test_csrf_wrong_password_throttling_and_no_secret_echo(setup):
    client, _, _ = setup
    assert (
        client.post(
            "/reviewer/session",
            headers={"Origin": "https://evil.example"},
            json={"username": "reviewer", "password": "correct-test-password"},
        ).status_code
        == 403
    )
    for _ in range(5):
        response = sign_in(client, "wrong-test-password")
        assert response.status_code == 401
        assert "wrong-test-password" not in response.text
    assert sign_in(client).status_code == 429


def test_expiry_rotation_and_password_change_invalidate_session(setup):
    client, settings, redis = setup
    sign_in(client)
    old = client.cookies.get(auth.COOKIE)
    sign_in(client)
    assert auth.session_key(old) not in redis.data
    assert list(redis.ttls.values()) == [auth.TTL, auth.TTL]
    settings.reviewer_password_hash = SecretStr(auth.password_hash("new-test-password"))
    assert client.post("/protected-review").status_code == 401
    sign_in(client, "new-test-password")
    redis.data.clear()  # Redis TTL eviction or restart must revoke access.
    assert client.post("/protected-review").status_code == 401


def test_cookie_mutations_require_origin(setup):
    client, _, _ = setup
    sign_in(client)
    del client.headers["origin"]
    assert client.post("/protected-review").status_code == 403
    assert client.delete("/reviewer/session").status_code == 403


def test_password_hash_is_salted_and_verifiable():
    first = auth.password_hash("long-private-test-password")
    assert first != auth.password_hash("long-private-test-password")
    assert "long-private-test-password" not in first
    assert auth.verify_password("long-private-test-password", first)
    assert not auth.verify_password("incorrect", first)


def test_workspace_auth_checks_session_scope_origin_and_revocation(setup):
    client, settings, redis = setup
    settings.workspace_auth_required = True
    assert client.get("/workspace/access").json() == {"sign_in_required": True}
    assert client.get("/workspace-data").status_code == 401
    assert sign_in(client).status_code == 200
    assert client.get("/workspace-data").json() == {
        "organization_id": str(settings.reviewer_organization_id)
    }
    assert (
        client.get("/workspace-data", headers={"X-Organization-ID": str(uuid4())}).status_code
        == 401
    )
    assert client.post("/workspace-data").status_code == 200
    assert (
        client.post("/workspace-data", headers={"Origin": "https://elsewhere.example"}).status_code
        == 403
    )
    assert client.delete("/reviewer/session").status_code == 200
    assert not redis.data
    assert client.get("/workspace-data").status_code == 401


def test_workspace_login_uses_slug_without_organization_header(setup):
    client, settings, _ = setup
    settings.workspace_auth_required = True
    org = Organization(
        id=settings.reviewer_organization_id,
        name="Forge Development",
        slug="forge-development",
        created_at=datetime.now(UTC),
    )
    session = client.app.dependency_overrides[get_session]()
    del client.headers["X-Organization-ID"]
    payload = {"workspace": org.slug, "username": "reviewer", "password": "correct-test-password"}
    assert client.post("/workspace/session", json=payload).status_code == 401
    session.scalar.side_effect = [org, None, org, None, None]
    rejected = client.post("/workspace/session", json={**payload, "password": "incorrect"})
    assert rejected.status_code == 401
    assert rejected.json()["error"]["message"] == "Invalid workspace, username, or password."
    assert client.cookies.get(auth.COOKIE) is None
    response = client.post("/workspace/session", json=payload)
    assert response.status_code == 200
    assert response.json()["slug"] == org.slug
    assert response.json()["id"] == str(org.id)
    assert (
        client.get("/workspace-data", headers={"X-Organization-ID": str(org.id)}).status_code == 200
    )
