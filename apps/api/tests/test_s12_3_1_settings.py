"""S12.3.1: the read-only settings endpoint."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons import YamlUtils

from apollo_api.app import create_app

PATH_KEYS = {
    "config",
    "beetsDb",
    "apolloDb",
    "backups",
    "logs",
    "inbox",
    "trash",
    "cache",
    "work",
    "reports",
}


def test_s12_3_1_1_resolved(
    configured_env: dict[str, Path], monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    for name in (
        "APOLLO_BIND_HOST",
        "APOLLO_JOB_HISTORY_LIMIT",
        "APOLLO_APPLE_RELOCATION_VERIFIED",
        "APOLLO_MUSIC_XML_PATH",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.chdir(tmp_path)
    with TestClient(create_app()) as client:
        response = client.get("/v1/settings")
    assert response.status_code == 200
    body = response.json()
    assert body["libraryRoot"] == str(configured_env["library"].resolve())
    assert body["stateDir"] == str(configured_env["state"].resolve())
    assert set(body["paths"]) == PATH_KEYS
    for value in body["paths"].values():
        assert Path(value).is_absolute()
        assert Path(value).is_relative_to(body["stateDir"])
    assert body["musicXmlPath"] is None
    assert body["bindHost"] == "127.0.0.1"
    assert body["appleRelocationVerified"] is False
    assert body["jobHistoryLimit"] == 500


def test_s12_3_1_2_template(configured_env: dict[str, Path]) -> None:
    with TestClient(create_app()) as client:
        body = client.get("/v1/settings").json()
    written = YamlUtils.read_file(Path(body["paths"]["config"]))
    assert body["pathTemplate"] == written["paths"]["default"]


def test_s12_3_1_3_read_only(configured_env: dict[str, Path]) -> None:
    with TestClient(create_app()) as client:
        assert client.patch("/v1/settings", json={}).status_code == 405
        assert client.put("/v1/settings", json={}).status_code == 405
        assert client.delete("/v1/settings").status_code == 405
