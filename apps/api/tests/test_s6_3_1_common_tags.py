"""S6.3.1: the common tags route."""

from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from beets.library import Library
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.index.scan import scan_paths
from tests.conftest import TrackSpec


def _specs(*albums: str) -> list[TrackSpec]:
    return [
        {"title": f"t{n}", "artist": "Z", "album": album, "genre": "Rock"}
        for n, album in enumerate(albums)
    ]


@contextmanager
def _scanned(
    root: Path, values: dict[str, dict[str, Any]] | None = None
) -> Iterator[tuple[TestClient, dict[str, int]]]:
    """Scan `root`, set per-title values on the actor, and yield ids by title."""

    def prepare(lib: Library) -> dict[str, int]:
        ids: dict[str, int] = {}
        for item in lib.items():
            for name, value in (values or {}).get(item.title, {}).items():
                item[name] = value
            item.store()
            ids[item.title] = item.id
        return ids

    app = create_app()
    with TestClient(app) as client:
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        yield client, app.state.library.submit(prepare).result()


def _common(client: TestClient, **body: Any) -> dict[str, Any]:
    response = client.post("/v1/tracks/common-tags", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_s6_3_1_1_uniform_mixed_absent(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_specs("A", "A", "A"))
    values: dict[str, dict[str, Any]] = {
        "t0": {"year": 2001, "legacy_id": "L1"},
        "t1": {"year": 2001, "legacy_id": "L1"},
        "t2": {"year": 2002, "legacy_id": "L1"},
    }
    with _scanned(root, values) as (client, _):
        body = _common(client, query="album:A")
        fields = body["fields"]
        assert body["scopeCount"] == 3
        assert fields["album"] == {
            "value": "A",
            "uniform": True,
            "distinctCount": 1,
            "presentCount": 3,
        }
        assert fields["year"]["uniform"] is False
        assert fields["year"]["distinctCount"] == 2
        assert fields["year"]["value"] is None
        assert fields["mood"]["presentCount"] == 0
        assert fields["mood"]["uniform"] is False
        assert fields["legacy_id"]["uniform"] is True
        assert fields["legacy_id"]["value"] == "L1"


def test_s6_3_1_2_lists(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_specs("A", "A", "A"))
    values: dict[str, dict[str, Any]] = {
        "t0": {"genres": ["Jazz", "Blues"]},
        "t1": {"genres": ["Jazz", "Blues"]},
        "t2": {"genres": ["Jazz"]},
    }
    with _scanned(root, values) as (client, _):
        genres = _common(client, query="album:A")["fields"]["genres"]
        assert genres["uniform"] is False
        assert genres["distinctCount"] == 2
        assert genres["presentCount"] == 3


def test_s6_3_1_3_scope(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_specs("A", "A", "A", "B"))
    with _scanned(root) as (client, by_title):
        ids = [by_title[t] for t in ("t0", "t1", "t2")]
        by_ids = _common(client, ids=ids)
        assert by_ids["scopeCount"] == 3
        assert _common(client, query="album:A") == by_ids
        assert _common(client, ids=[*ids, ids[0], 999999])["scopeCount"] == 3
        for bad in ({"ids": ids, "query": "album:A"}, {}, {"ids": []}):
            response = client.post("/v1/tracks/common-tags", json=bad)
            assert response.status_code == 422
            assert response.json()["type"] == "/problems/validation-error"
        response = client.post("/v1/tracks/common-tags", json={"query": "year:x..y"})
        assert response.status_code == 422
        assert response.json()["type"] == "/problems/invalid-query"


def test_s6_3_1_4_every_editable_field(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    root = fixture_library(_specs("A"))
    with _scanned(root) as (client, _):
        editable = {
            f["name"]
            for f in client.get("/v1/fields").json()["items"]
            if not f["readOnly"]
        }
        body = _common(client, query="album:nothing-matches-this")
        assert body["scopeCount"] == 0
        assert set(body["fields"]) == editable
        for record in body["fields"].values():
            assert record == {
                "value": None,
                "uniform": False,
                "distinctCount": 0,
                "presentCount": 0,
            }
