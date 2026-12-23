"""S5.2.1: the field descriptors route."""

from itertools import pairwise
from typing import Any, get_args, get_origin

from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.index.dto import TrackOut
from apollo_api.index.fields import FIELD_DESCRIPTORS


def test_s5_2_1_1_lists_descriptors() -> None:
    with TestClient(create_app()) as client:
        response = client.get("/v1/fields")
    assert response.status_code == 200
    items: list[dict[str, Any]] = response.json()["items"]
    assert len(items) == 18
    orders = [item["order"] for item in items]
    assert all(a < b for a, b in pairwise(orders))
    assert [item["name"] for item in items[:4]] == [
        "title",
        "album",
        "albumartist",
        "artist",
    ]
    assert set(items[0]) >= {
        "name",
        "label",
        "kind",
        "group",
        "order",
        "facet",
        "affectsPath",
        "help",
        "readOnly",
    }
    assert items[0]["affectsPath"] is True


def test_s5_2_1_2_pinned_to_track_out() -> None:
    kinds = {list[str]: "list", int: "integer", bool: "boolean", str: "text"}
    for descriptor in FIELD_DESCRIPTORS:
        assert descriptor.name in TrackOut.model_fields
        annotation = TrackOut.model_fields[descriptor.name].annotation
        if get_origin(annotation) is list:
            base: Any = list[str]
        else:
            args = [a for a in get_args(annotation) if a is not type(None)]
            base = args[0] if args else annotation
        assert kinds[base] == descriptor.kind, descriptor.name
