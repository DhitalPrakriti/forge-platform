"""Persistent, single-restaurant simulation. No real bookings or customer data."""

import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import date, datetime
from uuid import uuid4
from zoneinfo import ZoneInfo


class RestaurantStore:
    slots = ("17:00", "18:00", "19:00", "20:00")
    capacity = 12

    def __init__(self, path):
        self.path = str(path)
        with self.connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS entries (
                id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL,
                payload TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL,
                slot TEXT NOT NULL, party INTEGER NOT NULL, status TEXT NOT NULL
            )""")

    @contextmanager
    def connect(self):
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            yield db

    def validate(self, day, slot, party):
        parsed = date.fromisoformat(day)
        today = datetime.now(ZoneInfo("America/Vancouver")).date()
        if parsed.isoformat() != day or not 0 <= (parsed - today).days <= 90:
            raise ValueError("Use an ISO date within the next 90 days.")
        if slot not in self.slots or type(party) is not int or not 1 <= party <= 8:
            raise ValueError("Choose a listed slot and a party size from 1 to 8.")
        if datetime.combine(parsed, datetime.strptime(slot, "%H:%M").time()).replace(
            tzinfo=ZoneInfo("America/Vancouver")
        ) <= datetime.now(ZoneInfo("America/Vancouver")):
            raise ValueError("Choose a future slot.")

    def remaining(self, db, day, slot):
        used = db.execute(
            "SELECT COALESCE(SUM(party), 0) FROM entries "
            "WHERE day=? AND slot=? AND kind='reservation' AND status='confirmed'",
            (day, slot),
        ).fetchone()[0]
        return self.capacity - used

    def availability(self, day, party):
        result = []
        # Validate date/party even if today's first slot has already passed.
        self.validate(day, self.slots[-1], party)
        with self.connect() as db:
            for slot in self.slots:
                try:
                    self.validate(day, slot, party)
                except ValueError:
                    continue
                seats = self.remaining(db, day, slot)
                result.append({"time": slot, "available": seats >= party, "remaining_seats": seats})
        return {"demo": True, "date": day, "timezone": "America/Vancouver", "slots": result}

    def create(self, kind, day, slot, party, guest, request_key):
        if kind not in {"reservation", "waitlist"}:
            raise ValueError("Unknown operation.")
        if not guest.strip() or len(guest) > 80 or not 8 <= len(request_key) <= 100:
            raise ValueError("Supply a demo guest label and a request key of 8–100 characters.")
        payload = json.dumps([kind, day, slot, party, guest], separators=(",", ":"))
        with self.connect() as db:
            # Serialize capacity checks and writes, including across server processes.
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute(
                "SELECT id, payload, status FROM entries WHERE request_key=?", (request_key,)
            ).fetchone()
            if existing:
                if existing[1] != payload:
                    raise ValueError("Request key already belongs to different details.")
                return {"demo": True, "id": existing[0], "status": existing[2], "replayed": True}
            self.validate(day, slot, party)
            if kind == "reservation" and self.remaining(db, day, slot) < party:
                return {"demo": True, "status": "unavailable", "booked": False}
            identifier = str(uuid4())
            status = "confirmed" if kind == "reservation" else "waiting"
            db.execute(
                "INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (identifier, request_key, payload, kind, day, slot, party, status),
            )
            return {"demo": True, "id": identifier, "status": status, "replayed": False}

    def status(self, identifier):
        with self.connect() as db:
            row = db.execute(
                "SELECT kind, day, slot, party, status FROM entries WHERE id=?", (identifier,)
            ).fetchone()
        if not row:
            return {"demo": True, "status": "not_found"}
        return dict(zip(("kind", "date", "time", "party_size", "status"), row, strict=True)) | {
            "demo": True,
            "id": identifier,
        }

    def cancel(self, identifier):
        with self.connect() as db:
            changed = db.execute(
                "UPDATE entries SET status='cancelled' WHERE id=?", (identifier,)
            ).rowcount
        return {"demo": True, "id": identifier, "status": "cancelled" if changed else "not_found"}
