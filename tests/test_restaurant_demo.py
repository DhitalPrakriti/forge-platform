import asyncio
import importlib.util
import json
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from forge.tools import mcp_client

spec = importlib.util.spec_from_file_location(
    "restaurant_store", Path(__file__).resolve().parents[1] / "examples/restaurant_store.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
RestaurantStore = module.RestaurantStore


def tomorrow():
    return (datetime.now(ZoneInfo("America/Vancouver")).date() + timedelta(days=1)).isoformat()


def test_capacity_persistence_cancellation_and_idempotency(tmp_path):
    path = tmp_path / "restaurant.sqlite3"
    store = RestaurantStore(path)
    day = tomorrow()
    first = store.create("reservation", day, "19:00", 8, "Demo A", "request-one")
    assert first["status"] == "confirmed"
    assert RestaurantStore(path).status(first["id"])["party_size"] == 8
    assert store.create("reservation", day, "19:00", 8, "Demo A", "request-one")["replayed"]
    with pytest.raises(ValueError, match="different details"):
        store.create("reservation", day, "19:00", 7, "Demo A", "request-one")
    assert store.create("reservation", day, "19:00", 5, "Demo B", "request-two")["status"] == (
        "unavailable"
    )
    waiting = store.create("waitlist", day, "19:00", 5, "Demo B", "waitlist-two")
    assert store.status(waiting["id"])["status"] == "waiting"
    with store.connect() as db:
        assert store.remaining(db, day, "19:00") == 4
    assert store.cancel(first["id"])["status"] == "cancelled"
    assert store.cancel(first["id"])["status"] == "cancelled"
    # Retrying an old creation cannot recreate a cancelled booking.
    assert store.create("reservation", day, "19:00", 8, "Demo A", "request-one")["status"] == (
        "cancelled"
    )
    assert store.create("reservation", day, "19:00", 5, "Demo B", "request-two")["status"] == (
        "confirmed"
    )
    assert store.status(waiting["id"])["status"] == "waiting"
    assert store.status("missing")["status"] == "not_found"
    assert store.cancel("missing")["status"] == "not_found"


def test_concurrent_bookings_do_not_overbook(tmp_path):
    store = RestaurantStore(tmp_path / "restaurant.sqlite3")

    def book(index):
        return store.create("reservation", tomorrow(), "18:00", 8, "Demo", f"request-{index}")

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(book, range(2)))
    assert sorted(item["status"] for item in results) == ["confirmed", "unavailable"]


@pytest.mark.parametrize(
    "day,slot,party",
    [
        ("invalid", "19:00", 2),
        ("2000-01-01", "19:00", 2),
        ("2999-01-01", "19:00", 2),
        (None, "09:00", 2),
        (None, "19:00", 0),
    ],
)
def test_invalid_booking_rejected(tmp_path, day, slot, party):
    store = RestaurantStore(tmp_path / "restaurant.sqlite3")
    with pytest.raises(ValueError):
        store.create("reservation", day or tomorrow(), slot, party, "Demo", "request-test")


def test_restaurant_over_real_mcp_transport(tmp_path, monkeypatch):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    process = subprocess.Popen(
        [
            sys.executable,
            "examples/mcp_restaurant_server.py",
            "--port",
            str(port),
            "--database",
            str(tmp_path / "restaurant.sqlite3"),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}/mcp"
    monkeypatch.setenv("FORGE_MCP_SERVERS", json.dumps({"restaurant-demo": {"url": url}}))
    try:
        for _ in range(100):
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                    break
            except OSError:
                assert process.poll() is None, "Restaurant MCP failed to start"
                time.sleep(0.05)

        async def exercise():
            catalog = {item["name"]: item for item in await mcp_client.discover("restaurant-demo")}
            assert set(catalog) == {
                "restaurant_details",
                "check_availability",
                "create_reservation",
                "join_waitlist",
                "get_booking_status",
                "cancel_booking",
            }

            async def call(name, arguments):
                result = await mcp_client.execute(
                    {
                        "server": "restaurant-demo",
                        "endpoint_hash": mcp_client.digest(url),
                        "remote": catalog[name],
                    },
                    arguments,
                )
                # FastMCP wraps a generic dict return in its structured result field.
                value = result["structuredContent"]
                return value.get("result", value)

            assert (await call("restaurant_details", {}))["demo"]
            available = await call("check_availability", {"date": tomorrow(), "party_size": 4})
            assert len(available["slots"]) == 4
            booking = await call(
                "create_reservation",
                {
                    "date": tomorrow(),
                    "time": "19:00",
                    "party_size": 4,
                    "guest_label": "Demo Guest",
                    "request_key": "transport-request",
                },
            )
            assert booking["status"] == "confirmed"
            assert (await call("get_booking_status", {"id": booking["id"]}))[
                "status"
            ] == "confirmed"
            assert (await call("cancel_booking", {"id": booking["id"]}))["status"] == "cancelled"

        asyncio.run(exercise())
    finally:
        process.terminate()
        process.wait(timeout=5)
