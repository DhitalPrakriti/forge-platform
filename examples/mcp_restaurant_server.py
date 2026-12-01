"""Run a restaurant MCP sandbox with fictional reservations."""

import argparse
from pathlib import Path
from typing import Annotated, Any

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import Field
from restaurant_store import RestaurantStore

Party = Annotated[int, Field(ge=1, le=8)]
Guest = Annotated[str, Field(min_length=1, max_length=80)]
Key = Annotated[str, Field(min_length=8, max_length=100)]


def make_server(path, port=8041, host="127.0.0.1"):
    store = RestaurantStore(path)
    server = FastMCP(
        "FORGE restaurant demo",
        host=host,
        port=port,
        json_response=True,
        stateless_http=True,
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=["127.0.0.1:*", "localhost:*", "restaurant-demo:*"],
        ),
    )

    @server.tool()
    def restaurant_details() -> dict[str, Any]:
        """Read the fictional restaurant's hours and booking rules. Local simulation only."""
        return {
            "demo": True,
            "name": "FORGE Demo Bistro",
            "timezone": "America/Vancouver",
            "slots": list(store.slots),
            "seats_per_slot": store.capacity,
            "max_party_size": 8,
            "booking_window_days": 90,
            "rules": "Independent one-hour seating slots. Use fictional guest labels only. "
            "Waitlist entries do not reserve seats or automatically become bookings.",
        }

    @server.tool()
    def check_availability(date: str, party_size: Party) -> dict[str, Any]:
        """Check live DEMO seats for an ISO date (YYYY-MM-DD); times are America/Vancouver."""
        return store.availability(date, party_size)

    @server.tool()
    def create_reservation(
        date: str, time: str, party_size: Party, guest_label: Guest, request_key: Key
    ) -> dict[str, Any]:
        """Save a DEMO reservation after customer confirmation. No real restaurant is contacted.

        Reuse request_key for the same request; never change its details. Availability is
        checked atomically. Use a fictional guest label, not personal information.
        """
        return store.create("reservation", date, time, party_size, guest_label, request_key)

    @server.tool()
    def join_waitlist(
        date: str, time: str, party_size: Party, guest_label: Guest, request_key: Key
    ) -> dict[str, Any]:
        """Save a DEMO waitlist request after confirmation; this does not book a table.

        Reuse request_key for the same request. No notification or automatic seating occurs.
        """
        return store.create("waitlist", date, time, party_size, guest_label, request_key)

    @server.tool()
    def get_booking_status(id: str) -> dict[str, Any]:
        """Read a DEMO reservation or waitlist entry using its returned ID."""
        return store.status(id)

    @server.tool()
    def cancel_booking(id: str) -> dict[str, Any]:
        """Cancel a DEMO reservation or waitlist entry after customer confirmation."""
        return store.cancel(id)

    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8041)
    parser.add_argument("--database", type=Path, default=Path(".tools/restaurant-demo.sqlite3"))
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    args.database.parent.mkdir(parents=True, exist_ok=True)
    make_server(args.database, args.port, args.host).run(transport="streamable-http")
