"""S2.8.1: the facets API counts every match."""

from collections.abc import Callable, Sequence
from pathlib import Path

from fastapi.testclient import TestClient

from apollo_api.app import create_app
from tests.conftest import TrackSpec
from tests.test_s5_4_1_facets import _GENRES, _setup


def test_s2_8_1_1_facet_total(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    app = create_app()
    with TestClient(app) as client:
        _setup(fixture_library, app, _GENRES)
        body = client.get("/v1/facets/genres", params={"limit": 1}).json()
        assert len(body["values"]) == 1
        assert body["total"] == 3
        body = client.get("/v1/facets/genres", params={"prefix": "bl"}).json()
        assert body["total"] == 1
        body = client.get("/v1/facets/genres", params={"prefix": "zz"}).json()
        assert body["total"] == 0
