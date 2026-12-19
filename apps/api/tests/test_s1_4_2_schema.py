"""S1.4.2: baseline schema, models-match-migration and startup migration."""

import asyncio
import sqlite3
from pathlib import Path

from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from fastapi.testclient import TestClient
from rn_forge.sqlalchemy.migrate import run_migrations
from sqlalchemy.ext.asyncio import create_async_engine

from apollo_api.app import create_app
from apollo_api.migrations import METADATA, SCRIPT_LOCATION
from apollo_api.platform.settings import get_settings

TABLES = {
    "job",
    "job_log",
    "audit_entry",
    "setting",
    "playlist",
    "playlist_track",
    "artist_annotation",
    "album_annotation",
    "track_check",
    "apple_stat",
}


def _tables(path: Path) -> set[str]:
    with sqlite3.connect(path) as conn:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' "
            "AND name != 'alembic_version' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    return {row[0] for row in rows}


def _version(path: Path) -> list[str]:
    with sqlite3.connect(path) as conn:
        return [
            row[0] for row in conn.execute("SELECT version_num FROM alembic_version")
        ]


def test_s1_4_2_1_baseline_creates_tables(tmp_path: Path) -> None:
    path = tmp_path / "a.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{path}")
    assert _tables(path) == TABLES
    with sqlite3.connect(path) as conn:
        sql = " ".join(
            row[0] for row in conn.execute("SELECT sql FROM sqlite_master") if row[0]
        )
        indexes = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index'")
        }
    for name in (
        "pk_job",
        "fk_job_log_job_id_job",
        "uq_playlist_name",
        "uq_playlist_track_playlist_id",
    ):
        assert name in sql
    assert "ix_job_state" in indexes


def test_s1_4_2_2_models_match_migration(tmp_path: Path) -> None:
    path = tmp_path / "a.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{path}")

    async def diff() -> list[object]:
        engine = create_async_engine(f"sqlite+aiosqlite:///{path}")
        try:
            async with engine.connect() as conn:
                return await conn.run_sync(
                    lambda c: compare_metadata(MigrationContext.configure(c), METADATA)
                )
        finally:
            await engine.dispose()

    assert asyncio.run(diff()) == []


def test_s1_4_2_3_startup_migrates() -> None:
    path = get_settings().apollo_db_path
    for _ in range(2):
        with TestClient(create_app()):
            pass
        assert _version(path) == ["0002"]
        assert _tables(path) == TABLES
