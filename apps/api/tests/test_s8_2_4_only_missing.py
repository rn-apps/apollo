"""S8.2.4: missing counts and `onlyMissing` on both bulk edit routes."""

from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.scan import scan_paths
from apollo_api.platform.settings import get_settings
from apollo_api.validation.check import REQUIRED_TAGS
from apollo_api.workflows.common_tags import common_tags
from tests.test_s6_2_2_bulk_edit_job import _wait
from tests.test_s8_2_2_inbox_bulk import (
    _NAMES,
    Build,
    _language,
    _ok,
    _spec,
    _stage,
    _tag,
)


def _set(value: str, **extra: Any) -> list[dict[str, Any]]:
    return [{"op": "set", "field": "language", "value": value, **extra}]


def _client() -> TestClient:
    return TestClient(create_app(runner=FakeRunner()))


def test_s8_2_4_1_missing_counts(fixture_library: Build) -> None:
    # Two files lack a language: one has a blank string, one none.
    inbox = _stage(fixture_library, _NAMES)
    _tag(inbox / _NAMES[0], language="  ")
    _tag(inbox / _NAMES[2], language="eng")
    root = fixture_library([_spec(f"l{i}") for i in range(3)])
    files = sorted(root.rglob("l*.mp3"))
    _tag(files[0], language="  ")
    _tag(files[2], language="eng")
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        staged = _ok(client, "common-tags", _NAMES)["missing"]
        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        ids = [t["id"] for t in client.get("/v1/tracks").json()["items"]]
        response = client.post("/v1/tracks/common-tags", json={"ids": ids})
        assert response.status_code == 200, response.text
        indexed = response.json()["missing"]
    for missing in (staged, indexed):
        assert list(missing) == list(REQUIRED_TAGS)
        assert missing["language"] == 2
        assert missing["title"] == 0

    blank = dict.fromkeys((d.name for d in FIELD_DESCRIPTORS), None)
    tracks = [{**blank, "language": " "}, {**blank, "language": "eng"}]
    assert common_tags(tracks, FIELD_DESCRIPTORS).missing["language"] == 1


def test_s8_2_4_2_only_missing(fixture_library: Build) -> None:
    inbox = _stage(fixture_library, _NAMES)
    _tag(inbox / _NAMES[2], language="eng")
    root = fixture_library([_spec(f"l{i}") for i in range(3)])
    files = sorted(root.rglob("l*.mp3"))
    _tag(files[2], language="eng")
    staged_third = (inbox / _NAMES[2]).read_bytes()
    library_third = files[2].read_bytes()
    only = _set("deu", onlyMissing=True)
    assert get_settings().library_root == root
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        every = _ok(client, "bulk-edit", _NAMES, operations=_set("deu"))
        assert every["affected"] == 3
        plan = _ok(client, "bulk-edit", _NAMES, operations=only)
        assert [item["path"] for item in plan["items"]] == _NAMES[:2]
        done = _ok(
            client,
            "bulk-edit",
            _NAMES,
            operations=only,
            dryRun=False,
            planToken=plan["planToken"],
        )
        assert done["changed"] == 2
        assert [_language(inbox / name) for name in _NAMES] == ["deu", "deu", "eng"]
        assert (inbox / _NAMES[2]).read_bytes() == staged_third

        app.state.library.submit(lambda lib: scan_paths(lib, root)).result()
        items = client.get("/v1/tracks").json()["items"]
        ids = {i["title"]: i["id"] for i in items}
        body = {"ids": list(ids.values())}

        def bulk(**extra: Any) -> Any:
            response = client.post("/v1/tracks/bulk-edit", json={**body, **extra})
            assert response.status_code in {200, 202}, response.text
            return response.json()

        assert bulk(operations=_set("deu"))["affected"] == 3
        plan = bulk(operations=only)
        assert plan["affected"] == 2
        assert {item["id"] for item in plan["items"]} == {ids["l0"], ids["l1"]}
        job = bulk(operations=only, dryRun=False, planToken=plan["planToken"])
        done = _wait(client, job["jobId"])
        assert done["state"] == "succeeded", done
        assert done["result"]["changed"] == 2
        assert files[2].read_bytes() == library_third
        for title in ("l0", "l1"):
            track = client.get(f"/v1/tracks/{ids[title]}").json()
            assert track["language"] == "deu"
