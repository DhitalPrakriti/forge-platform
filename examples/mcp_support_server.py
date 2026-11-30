"""Fictional help desk with durable, idempotent reply recording."""

import argparse
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Annotated

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import Field

TICKET_ID = "SUP-1001"


def make_server(database: Path, host: str = "127.0.0.1") -> FastMCP:
    with closing(sqlite3.connect(database)) as db, db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS replies "
            "(request_key TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, message TEXT NOT NULL)"
        )
    server = FastMCP(
        "FORGE support sandbox",
        host=host,
        port=8043,
        json_response=True,
        stateless_http=True,
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=["localhost:*", "127.0.0.1:*", "support-sandbox:*"],
        ),
    )

    @server.tool()
    def read_ticket(ticket_id: Annotated[str, Field(min_length=1, max_length=40)]) -> dict:
        """Read a fictional support ticket. Use SUP-1001 for the demo."""
        if ticket_id != TICKET_ID:
            return {"status": "not_found", "demo": True}
        return {
            "status": "open",
            "demo": True,
            "ticket_id": ticket_id,
            "subject": "Where can I find my invoice?",
            "message": "I need a copy of last month's invoice for my records.",
        }

    @server.tool()
    def record_reply(
        ticket_id: Annotated[str, Field(min_length=1, max_length=40)],
        message: Annotated[str, Field(min_length=1, max_length=2000)],
        request_key: Annotated[str, Field(min_length=8, max_length=100)],
    ) -> dict:
        """Record a reply in the sandbox. Reuse the request key for identical retries.

        The tool does not contact customers. Propose the exact reply for review.
        """
        if ticket_id != TICKET_ID:
            return {"status": "not_found", "demo": True}
        with closing(sqlite3.connect(database)) as db, db:
            db.execute(
                "INSERT INTO replies VALUES (?, ?, ?) ON CONFLICT(request_key) DO NOTHING",
                (request_key, ticket_id, message),
            )
            stored = db.execute(
                "SELECT ticket_id, message FROM replies WHERE request_key = ?", (request_key,)
            ).fetchone()
        if stored != (ticket_id, message):
            return {"status": "conflict", "demo": True}
        return {"status": "recorded", "demo": True, "ticket_id": ticket_id, "reply_id": request_key}

    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--database", type=Path, required=True)
    args = parser.parse_args()
    make_server(args.database, args.host).run(transport="streamable-http")
