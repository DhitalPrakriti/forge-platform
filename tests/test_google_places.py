import asyncio
import importlib.util
from pathlib import Path

import httpx
import pytest

spec = importlib.util.spec_from_file_location(
    "google_places", Path(__file__).resolve().parents[1] / "examples/google_places.py"
)
places = importlib.util.module_from_spec(spec)
spec.loader.exec_module(places)


def test_search_uses_bounded_restaurant_query_and_fixed_fields():
    def handle(request):
        import json

        assert str(request.url) == "https://places.googleapis.com/v1/places:searchText"
        assert request.headers["X-Goog-Api-Key"] == "test-key"
        assert "OpeningHours" not in request.headers["X-Goog-FieldMask"]
        assert "*" not in request.headers["X-Goog-FieldMask"]
        body = json.loads(request.content)
        assert body["pageSize"] == 5 and body["strictTypeFiltering"]
        return httpx.Response(
            200,
            json={
                "places": [
                    {
                        "id": "abc",
                        "displayName": {"text": "Cafe"},
                        "attributions": [
                            {"provider": "Example", "providerUri": "https://example.com"}
                        ],
                    }
                ]
            },
        )

    result = asyncio.run(
        places.search_restaurants(
            "Cafe Vancouver", key="test-key", transport=httpx.MockTransport(handle)
        )
    )
    assert result["restaurants"][0]["place_id"] == "abc"
    assert result["restaurants"][0]["attributions"]
    assert result["source"] == "Google Maps"


@pytest.mark.parametrize(
    "current,expected", [({}, None), ({"openNow": False}, False), ({"openNow": True}, True)]
)
def test_missing_hours_are_not_closed(current, expected):
    result = asyncio.run(
        places.restaurant_hours(
            "abc",
            key="test-key",
            transport=httpx.MockTransport(
                lambda r: httpx.Response(200, json={"id": "abc", "currentOpeningHours": current})
            ),
        )
    )
    assert result["open_now"] is expected
    assert result["hours_available"] is bool(current)


@pytest.mark.parametrize("status", [301, 400, 401, 403, 404, 429, 500])
def test_upstream_errors_do_not_expose_payloads_or_keys(status):
    with pytest.raises(places.PlacesError) as error:
        asyncio.run(
            places.restaurant_hours(
                "abc",
                key="private-test-key",
                transport=httpx.MockTransport(
                    lambda r: httpx.Response(
                        status, text="sensitive upstream response private-test-key"
                    )
                ),
            )
        )
    assert "private-test-key" not in str(error.value)
    assert "sensitive" not in str(error.value)


def test_invalid_id_and_missing_key_never_make_request():
    def handle(request):
        pytest.fail("No request should be sent")

    with pytest.raises(places.PlacesError, match="place_id"):
        asyncio.run(
            places.restaurant_hours(
                "../../secrets", key="test", transport=httpx.MockTransport(handle)
            )
        )
    with pytest.raises(places.PlacesError, match="NOT_CONFIGURED"):
        asyncio.run(places.restaurant_hours("abc", key="", transport=httpx.MockTransport(handle)))


def test_large_response_rejected():
    with pytest.raises(places.PlacesError, match="TOO_LARGE"):
        asyncio.run(
            places.restaurant_hours(
                "abc",
                key="test",
                transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b" " * 128001)),
            )
        )


def test_formatted_key_is_rejected_without_exposing_it():
    with pytest.raises(places.PlacesError, match="KEY_FORMAT") as error:
        asyncio.run(places.restaurant_hours("abc", key="“private-key”"))
    assert "private-key" not in str(error.value)
