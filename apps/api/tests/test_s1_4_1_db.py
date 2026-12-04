"""S1.4.1: apollo.db engine pragmas and the per-request session dependency."""

import asyncio
from pathlib import Path

from fastapi import Response
from fastapi.testclient import TestClient
from sqlalchemy import text

from apollo_api.app import create_app
from apollo_api.platform.db import Session, open_database
from apollo_api.platform.errors import NotFoundError
from apollo_api.platform.settings import get_settings


def test_s1_4_1_1_engine_pragmas(tmp_path: Path) -> None:
    path = tmp_path / "db" / "a.db"

    async def pragmas() -> dict[str, object]:
        engine, _ = open_database(path)
        try:
            async with engine.connect() as conn:
                return {
                    name: (await conn.execute(text(f"PRAGMA {name}"))).scalar_one()
                    for name in (
                        "journal_mode",
                        "foreign_keys",
                        "busy_timeout",
                        "synchronous",
                    )
                }
        finally:
            await engine.dispose()

    assert asyncio.run(pragmas()) == {
        "journal_mode": "wal",
        "foreign_keys": 1,
        "busy_timeout": 5000,
        "synchronous": 1,
    }
    assert path.parent.is_dir()


def test_s1_4_1_2_session_dependency() -> None:
    app = create_app()

    async def ok(db: Session) -> Response:
        await db.execute(text("INSERT INTO t (x) VALUES ('ok')"))
        return Response(status_code=204)

    async def fail(db: Session) -> Response:
        await db.execute(text("INSERT INTO t (x) VALUES ('fail')"))
        raise NotFoundError("gone")

    app.add_api_route("/t/ok", ok, methods=["POST"], status_code=204)
    app.add_api_route("/t/fail", fail, methods=["POST"])
    path = get_settings().apollo_db_path

    async def run(sql: str) -> list[str]:
        engine, sessions = open_database(path)
        try:
            async with sessions() as db:
                rows = (
                    [str(r[0]) for r in (await db.execute(text(sql))).all()]
                    if sql.startswith("SELECT")
                    else []
                )
                if not sql.startswith("SELECT"):
                    await db.execute(text(sql))
                    await db.commit()
                return rows
        finally:
            await engine.dispose()

    with TestClient(app) as client:
        asyncio.run(run("CREATE TABLE t (x TEXT)"))
        assert client.post("/t/ok").status_code == 204
        assert client.post("/t/fail").status_code == 404
        assert asyncio.run(run("SELECT x FROM t")) == ["ok"]
        assert path.exists()
