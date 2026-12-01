import importlib.util
import os
import sys
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "dev_launcher", Path(__file__).resolve().parents[1] / "scripts/dev.py"
)
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)


def test_environment_uses_single_root_file(tmp_path, monkeypatch):
    monkeypatch.setattr(dev, "ROOT", tmp_path)
    (tmp_path / ".tools").mkdir()
    (tmp_path / ".env").write_text(
        "FORGE_GOOGLE_PLACES_API_KEY=test-places\nFORGE_MODEL_BACKEND=fake\n"
        "FORGE_DATABASE_URL=postgresql+asyncpg://example/test\n"
    )
    (tmp_path / ".tools/model-provider.env").write_text("FORGE_MODEL_BACKEND=stale\n")
    env = dev.environment()
    assert env["FORGE_GOOGLE_PLACES_API_KEY"] == "test-places"
    assert env["FORGE_MODEL_BACKEND"] == "fake"
    assert env["FORGE_DATABASE_URL"] == "postgresql+asyncpg://example/test"


def test_reuses_listening_service_without_starting_child(monkeypatch):
    monkeypatch.setattr(dev, "listening", lambda port: True)
    dev.start("existing", ["does-not-exist"], {}, port=8000)
    assert not dev.CHILDREN


def test_started_child_is_stopped_and_logs_are_local(tmp_path, monkeypatch):
    (tmp_path / ".tools").mkdir()
    monkeypatch.setattr(dev, "ROOT", tmp_path)
    try:
        dev.start(
            "test",
            [sys.executable, "-c", "import time; time.sleep(60)"],
            os.environ.copy(),
            cwd=tmp_path,
        )
        child = dev.CHILDREN[-1]
        assert child.poll() is None
        assert (tmp_path / ".tools/dev-test.log").exists()
        dev.stop()
        assert child.poll() is not None
    finally:
        dev.stop()
        dev.CHILDREN.clear()


def test_startup_failure_is_reported_without_log_content(tmp_path, monkeypatch):
    (tmp_path / ".tools").mkdir()
    monkeypatch.setattr(dev, "ROOT", tmp_path)
    monkeypatch.setattr(dev, "listening", lambda port: False)
    try:
        with pytest.raises(RuntimeError, match="Check .tools/dev-test.log"):
            dev.start(
                "test",
                [sys.executable, "-c", "raise SystemExit(2)"],
                os.environ.copy(),
                cwd=tmp_path,
                port=9999,
            )
    finally:
        dev.stop()
        dev.CHILDREN.clear()
