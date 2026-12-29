"""The maintenance routes: sizes, logs, configuration and cache rebuild (S14.4.1)."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Query
from rn_forge.web import NotFound, WireModel

from apollo_api.index.snapshot import invalidate_all
from apollo_api.platform.settings import Settings, get_settings
from apollo_api.workflows.maintenance import (
    effective_config,
    log_files,
    tail,
    tree_size,
)

router = APIRouter(prefix="/v1/maintenance", tags=["maintenance"])


class SizeOut(WireModel):
    """One apollo folder or database and what it holds."""

    key: str
    path: str
    bytes: int
    files: int


class LogFileOut(WireModel):
    """One log file."""

    name: str
    bytes: int
    modified_at: datetime


class MaintenanceOut(WireModel):
    """The sizes of apollo's own files, and its logs, newest first."""

    sizes: list[SizeOut]
    logs: list[LogFileOut]


class ConfigOut(WireModel):
    """The effective configuration, secrets redacted."""

    path: str
    beets: dict[str, Any]
    settings: dict[str, Any]


class LogOut(WireModel):
    """The last lines of one log file."""

    name: str
    lines: list[str]
    total_lines: int


def _overview(settings: Settings) -> MaintenanceOut:
    paths = {
        "state": settings.state_dir,
        "inbox": settings.inbox_path,
        "trash": settings.trash_path,
        "cache": settings.cache_path,
        "work": settings.work_path,
        "logs": settings.logs_path,
        "backups": settings.backups_path,
        "beetsDb": settings.beets_db_path,
        "apolloDb": settings.apollo_db_path,
    }
    sizes: list[SizeOut] = []
    for key, path in paths.items():
        resolved = path.expanduser().resolve()
        total, files = tree_size(resolved)
        sizes.append(SizeOut(key=key, path=str(resolved), bytes=total, files=files))
    logs: list[LogFileOut] = []
    for log in log_files(settings.logs_path):
        info = log.stat()
        logs.append(
            LogFileOut(
                name=log.name,
                bytes=info.st_size,
                modified_at=datetime.fromtimestamp(info.st_mtime, UTC),
            )
        )
    return MaintenanceOut(sizes=sizes, logs=logs)


def _config(settings: Settings) -> ConfigOut:
    if not settings.config_path.is_file():
        raise NotFound("generated beets configuration not found")
    beets, resolved = effective_config(settings)
    return ConfigOut(
        path=str(settings.config_path.expanduser().resolve()),
        beets=beets,
        settings=resolved,
    )


def _log(settings: Settings, name: str, lines: int) -> LogOut:
    # Only a listed name is opened, so a request cannot name a path.
    path = next((p for p in log_files(settings.logs_path) if p.name == name), None)
    if path is None:
        raise NotFound("log file {} not found", name)
    kept, total = tail(path, lines)
    return LogOut(name=name, lines=kept, total_lines=total)


@router.get("", operation_id="maintenanceGet")
async def read_overview() -> MaintenanceOut:
    """Return the size of each apollo folder and database, and the log files."""
    return await asyncio.to_thread(_overview, get_settings())


@router.get("/config", operation_id="maintenanceConfigGet")
async def read_config() -> ConfigOut:
    """Return the generated beets configuration and the resolved settings."""
    return await asyncio.to_thread(_config, get_settings())


@router.get("/logs/{name}", operation_id="maintenanceLogGet")
async def read_log(name: str, lines: int = Query(500, ge=1, le=2000)) -> LogOut:
    """Return the last lines of one listed log file."""
    return await asyncio.to_thread(_log, get_settings(), name, lines)


@router.post(
    "/caches/rebuild", operation_id="maintenanceCachesRebuild", status_code=204
)
async def rebuild_caches() -> None:
    """Drop the in-memory snapshots; each is rebuilt on its next read (ADR-0006)."""
    invalidate_all()
