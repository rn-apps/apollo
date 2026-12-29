"""S12.1.1: the dashboard route."""

import shutil
import time
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from mediafile import MediaFile
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.apple.models import AppleStat
from apollo_api.index.scan import scan_paths
from apollo_api.platform.settings import get_settings
from tests.conftest import TrackSpec

Build = Callable[[Sequence[TrackSpec]], Path]

_DAY = 86_400.0


def _spec(title: str, **extra: Any) -> TrackSpec:
    spec: TrackSpec = {"title": title, "artist": "A", "album": "X", "genre": "Rock"}
    spec.update(extra)  # type: ignore[typeddict-item]
    return spec


def _index(app: Any, root: Path) -> None:
    app.state.library.submit(lambda lib: scan_paths(lib, root)).result()


def _age(app: Any, days: dict[str, float]) -> None:
    """Set each titled track's `added` to that many days ago."""

    def act(lib: Any) -> None:
        for item in lib.items():
            item.added = time.time() - days[item.title] * _DAY
            item.store()

    app.state.library.submit(act).result()


def _wait(client: TestClient, job_id: str) -> None:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        body = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in {"succeeded", "failed"}:
            assert body["state"] == "succeeded", body["error"]
            return
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def _check(client: TestClient) -> None:
    response = client.post("/v1/jobs", json={"type": "check", "payload": {}})
    assert response.status_code == 202, response.text
    _wait(client, response.json()["jobId"])


def _dashboard(client: TestClient) -> dict[str, Any]:
    response = client.get("/v1/dashboard")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_s12_1_1_1_totals(fixture_library: Build) -> None:
    root = fixture_library(
        [
            _spec("One"),
            _spec("Two"),
            _spec("Three", artist="B", album="Y", ext="flac"),
        ]
    )
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _age(app, {"One": 1, "Two": 2, "Three": 30})
        _check(client)
        tracks = client.get("/v1/tracks").json()["items"]
        length = sum(t["length"] for t in tracks)
        rates = [t["bitrate"] for t in tracks if t["bitrate"]]
        totals = _dashboard(client)["totals"]
        assert totals == {
            "tracks": 3,
            "albums": 2,
            "artists": 2,
            "durationSeconds": round(length),
            "bytes": sum(Path(t["path"]).stat().st_size for t in tracks),
            "formats": {"MP3": 2, "FLAC": 1},
            "avgBitrate": round(sum(rates) / len(rates)),
            "avgDurationSeconds": round(length / 3, 1),
            "addedLast7d": 2,
        }
        assert list(totals["formats"]) == ["MP3", "FLAC"]


def test_s12_1_1_2_attention(fixture_library: Build) -> None:
    root = fixture_library([_spec("Good"), _spec("Bare")])
    for title in ("Good", "Bare"):
        media = MediaFile(str(root / "Rock" / "A" / "X" / f"{title}.mp3"))
        media.composers = ["C"]
        if title == "Good":
            media.language = "eng"
        media.save()
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        inbox = get_settings().inbox_path
        inbox.mkdir(parents=True, exist_ok=True)
        shutil.copy(root / "Rock" / "A" / "X" / "Good.mp3", inbox / "staged.mp3")

        before = _dashboard(client)["attention"]
        assert before["failingChecks"] == 0
        assert set(before["byRule"].values()) == {0}
        assert before["checkedAt"] is None
        assert before["staleChecks"] == 2
        assert before["inboxStaged"] == 1

        _check(client)
        after = _dashboard(client)["attention"]
        assert after["failingChecks"] == 1
        assert after["byRule"]["missing-tags"] == 1
        assert after["checkedAt"] is not None
        assert after["staleChecks"] == 0
        assert after["inboxStaged"] == 1


def test_s12_1_1_3_recent(fixture_library: Build) -> None:
    genres = ["Rock", "Rock", "Soul", "Pop", "Jazz", "Folk", "Blues"]
    titles = [f"T{n}" for n in range(len(genres))]
    root = fixture_library(
        [_spec(t, genre=g) for t, g in zip(titles, genres, strict=True)]
    )
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        _age(app, {title: n + 1 for n, title in enumerate(titles)})
        items = client.get("/v1/tracks").json()["items"]
        url = f"/v1/tracks/{items[0]['id']}"
        change = {"changes": {"artist": "New"}}
        plan = client.patch(url, json=change).json()
        edit = client.patch(
            url, json={**change, "dryRun": False, "planToken": plan["planToken"]}
        ).json()["batchId"]
        undo_url = f"/v1/audit/batches/{edit}/undo"
        token = client.post(undo_url, json={}).json()["planToken"]
        job_id = client.post(
            undo_url, json={"dryRun": False, "planToken": token}
        ).json()["jobId"]
        _wait(client, job_id)

        body = _dashboard(client)
        assert [t["title"] for t in body["recentlyAdded"]] == titles[:6]
        assert body["genres"] == [
            {"value": "Rock", "count": 2},
            {"value": "Blues", "count": 1},
            {"value": "Folk", "count": 1},
            {"value": "Jazz", "count": 1},
            {"value": "Pop", "count": 1},
        ]
        assert [j["id"] for j in body["recentJobs"]] == [job_id]
        undo, first = body["recentBatches"]
        assert first["batchId"] == edit
        assert (first["op"], first["count"], first["undone"]) == ("tag_write", 1, True)
        assert (undo["op"], undo["count"], undo["undone"]) == ("tag_write", 1, False)
        assert undo["at"] >= first["at"]


def test_s12_1_1_4_apple() -> None:
    app = create_app(runner=FakeRunner())
    when = datetime(2026, 1, 2, tzinfo=UTC)

    def stat(name: str, plays: int, rating: int | None, loved: bool) -> AppleStat:
        return AppleStat(
            path=f"/music/{name}.mp3",
            play_count=plays,
            rating=rating,
            loved=loved,
            source_path="/export.xml",
            imported_at=when,
        )

    async def insert() -> None:
        async with app.state.sessions() as session:
            session.add_all(
                [
                    stat("a", 5, None, True),
                    stat("b", 9, 60, True),
                    stat("c", 1, 100, True),
                    stat("d", 7, 60, True),
                    stat("e", 3, None, False),
                    stat("f", 0, None, False),
                ]
            )
            await session.commit()

    with TestClient(app) as client:
        assert _dashboard(client)["apple"] == {
            "importedAt": None,
            "mostPlayed": [],
            "mostLoved": [],
        }
        client.portal.call(insert)  # type: ignore[union-attr]
        apple = _dashboard(client)["apple"]
        assert datetime.fromisoformat(apple["importedAt"]) == when
        assert [r["title"] for r in apple["mostPlayed"]] == ["b", "d", "a", "e"]
        assert [r["title"] for r in apple["mostLoved"]] == ["c", "b", "d"]
        assert apple["mostLoved"][0] == {
            "path": "/music/c.mp3",
            "title": "c",
            "playCount": 1,
            "rating": 100,
            "loved": True,
        }
