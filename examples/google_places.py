"""Read-only Places API adapter. Fixed endpoints and fields; no model-supplied URLs."""

import os
import re
from datetime import UTC, datetime
from pathlib import Path

import httpx
from dotenv import dotenv_values

FIELDS = "id,displayName,formattedAddress,googleMapsUri,businessStatus,attributions"
DETAIL_FIELDS = FIELDS + (
    ",regularOpeningHours,currentOpeningHours,internationalPhoneNumber,websiteUri,utcOffsetMinutes"
)


class PlacesError(Exception):
    """Only controlled messages are returned; never upstream payloads or credentials."""


def api_key():
    path = Path(__file__).resolve().parents[1] / ".env"
    # Read on each call so saving the private key does not require a process restart.
    return (
        dotenv_values(path).get("FORGE_GOOGLE_PLACES_API_KEY")
        or os.environ.get("FORGE_GOOGLE_PLACES_API_KEY", "")
    ).strip()


async def request(method, suffix, mask, body=None, *, transport=None, key=None):
    credential = api_key() if key is None else key
    if not credential:
        raise PlacesError("GOOGLE_PLACES_NOT_CONFIGURED: save your key in the root .env file")
    if not credential.isascii() or any(c.isspace() for c in credential):
        raise PlacesError("GOOGLE_PLACES_KEY_FORMAT: copy the plain key without extra formatting")
    try:
        async with httpx.AsyncClient(
            timeout=15, follow_redirects=False, trust_env=False, transport=transport
        ) as client:
            async with client.stream(
                method,
                "https://places.googleapis.com/v1/" + suffix,
                headers={"X-Goog-Api-Key": credential, "X-Goog-FieldMask": mask},
                json=body,
            ) as response:
                if response.status_code != 200:
                    messages = {
                        400: "GOOGLE_PLACES_INVALID_REQUEST",
                        401: "GOOGLE_PLACES_KEY_REJECTED",
                        403: "GOOGLE_PLACES_ACCESS_DENIED: check key restrictions, API and billing",
                        404: "GOOGLE_PLACE_NOT_FOUND",
                        429: "GOOGLE_PLACES_QUOTA_EXCEEDED",
                    }
                    raise PlacesError(
                        messages.get(response.status_code, "GOOGLE_PLACES_UNAVAILABLE")
                    )
                content = bytearray()
                async for chunk in response.aiter_bytes():
                    content.extend(chunk)
                    if len(content) > 128_000:
                        raise PlacesError("GOOGLE_PLACES_RESPONSE_TOO_LARGE")
                import json

                data = json.loads(content)
                if not isinstance(data, dict):
                    raise PlacesError("GOOGLE_PLACES_INVALID_RESPONSE")
                return data
    except PlacesError:
        raise
    except Exception:
        raise PlacesError("GOOGLE_PLACES_UNAVAILABLE") from None


def place_summary(place):
    return {
        "place_id": place.get("id"),
        "name": place.get("displayName", {}).get("text"),
        "address": place.get("formattedAddress"),
        "google_maps_url": place.get("googleMapsUri"),
        "business_status": place.get("businessStatus", "UNKNOWN"),
        "attributions": place.get("attributions", []),
    }


def envelope():
    return {
        "source": "Google Maps",
        "retrieved_at": datetime.now(UTC).isoformat(),
        "notice": "Attribute results to Google Maps and include the returned source link. "
        "Hours can change. Missing hours mean unknown, not closed. "
        "Live waitlists, seating availability and bookings are not provided by these tools.",
    }


async def search_restaurants(query, **kwargs):
    if not isinstance(query, str) or not 2 <= len(query.strip()) <= 200:
        raise PlacesError(
            "Supply a restaurant name and city, or cuisine and location (2–200 chars)."
        )
    data = await request(
        "POST",
        "places:searchText",
        ",".join("places." + f for f in FIELDS.split(",")),
        {
            "textQuery": query.strip(),
            "includedType": "restaurant",
            "strictTypeFiltering": True,
            "pageSize": 5,
        },
        **kwargs,
    )
    return envelope() | {"restaurants": [place_summary(p) for p in data.get("places", [])[:5]]}


async def restaurant_hours(place_id, **kwargs):
    if not isinstance(place_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,255}", place_id):
        raise PlacesError("Use a place_id returned by search_restaurants, not a URL.")
    data = await request("GET", "places/" + place_id, DETAIL_FIELDS, **kwargs)
    current = data.get("currentOpeningHours", {})
    regular = data.get("regularOpeningHours", {})
    return (
        envelope()
        | place_summary(data)
        | {
            "open_now": current.get("openNow"),
            "current_hours": current.get("weekdayDescriptions", []),
            "regular_hours": regular.get("weekdayDescriptions", []),
            "next_open_time": current.get("nextOpenTime"),
            "next_close_time": current.get("nextCloseTime"),
            "utc_offset_minutes": data.get("utcOffsetMinutes"),
            "phone": data.get("internationalPhoneNumber"),
            "website": data.get("websiteUri"),
            "hours_available": bool(current or regular),
        }
    )
