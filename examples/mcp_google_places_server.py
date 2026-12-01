"""Read-only Google Places tools over loopback MCP. Requires a private Places API key."""

import argparse
from typing import Annotated, Any

from google_places import restaurant_hours, search_restaurants
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import Field


def make_server(port=8042, host="127.0.0.1"):
    server = FastMCP(
        "FORGE Google Places",
        host=host,
        port=port,
        json_response=True,
        stateless_http=True,
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=["127.0.0.1:*", "localhost:*", "google-places:*"],
        ),
    )

    @server.tool(name="search_restaurants")
    async def search(query: Annotated[str, Field(min_length=2, max_length=200)]) -> dict[str, Any]:
        """Find up to five real restaurants on Google Maps. Include a name/cuisine AND city.

        Ask the customer to choose when matches are ambiguous. Cite Google Maps with the
        returned link. Returns place IDs for get_restaurant_hours. No waitlists or bookings.
        """
        return await search_restaurants(query)

    @server.tool(name="get_restaurant_hours")
    async def details(
        place_id: Annotated[str, Field(min_length=1, max_length=255)],
    ) -> dict[str, Any]:
        """Get current/regular opening hours and contact details for a Google place ID.

        Use a place_id from search_restaurants. Hours are local to the restaurant; missing
        data is UNKNOWN, not closed. Cite Google Maps and its returned link. Do not infer
        table availability or waitlist status from opening hours. This cannot book a table.
        """
        return await restaurant_hours(place_id)

    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8042)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    make_server(args.port, args.host).run(transport="streamable-http")
