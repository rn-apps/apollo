"""The maintenance routes: sizes, logs, configuration, caches and cleanups."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any, Final

from fastapi import APIRouter, Query, Request
from pydantic import Field
from rn_forge.sqlalchemy.jobs import Job, JobState
from rn_forge.web import DomainConflict, NotFound, ValidationFailed, WireModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.snapshot import invalidate_all
from apollo_api.media.trash import check_trash
from apollo_api.platform.models import utcnow
from apollo_api.platform.settings import Settings, get_settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.cleanup import (
    TTL_DAYS,
    PrunedBatch,
    apply_empty,
    apply_prune,
    plan_empty,
    plan_prune,
)
from apollo_api.workflows.maintenance import (
    effective_config,
    log_files,
    tail,
    tree_size,
)
from apollo_api.workflows.plans import (
    PlanItemOut,
    PlanOut,
    RefusalOut,
    TargetState,
    plan_token,
    require_plan_token,
)

router = APIRouter(prefix="/v1/maintenance", tags=["maintenance"])

PREVIEW_LIMIT: Final = 200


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


class PruneIn(WireModel):
    """The age past which history is pruned; a dry run unless `dry_run` is false."""

    older_than_days: int = Field(TTL_DAYS, ge=1, le=36500)
    dry_run: bool = True
    plan_token: str | None = None


class EmptyTrashIn(WireModel):
    """Empty the trash of unreferenced files; a dry run unless `dry_run` is false."""

    dry_run: bool = True
    plan_token: str | None = None


class CleanupOut(WireModel):
    """What a cleanup removed, and how many files it could not."""

    batch_id: str
    files: int
    bytes: int
    failed: int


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


def _checked(settings: Settings) -> None:
    try:
        check_trash(settings.trash_path, settings.library_root)
    except ValueError as exc:
        raise DomainConflict("{}", str(exc)) from exc


def _plan_out(
    items: list[PlanItemOut], refusals: list[RefusalOut], token: str
) -> PlanOut:
    return PlanOut(
        items=items[:PREVIEW_LIMIT],
        refusals=refusals,
        affected=len(items),
        truncated=len(items) > PREVIEW_LIMIT,
        plan_token=token,
    )


async def _require_idle(sessions: async_sessionmaker[AsyncSession]) -> None:
    """Refuse while a job runs: a running undo may be about to restore from a file."""
    query = select(Job.id).where(Job.state == JobState.RUNNING).limit(1)
    async with sessions() as session:
        if (await session.execute(query)).first() is not None:
            raise DomainConflict("a job is running; try again when it has finished")


def _batch_item(batch: PrunedBatch) -> PlanItemOut:
    return PlanItemOut(
        id=0,
        path=f"{batch.created_at:%Y-%m-%d %H:%M} · {batch.batch_id[:8]}",
        before={
            "entries": batch.entries,
            "backups": len(batch.files),
            "bytes": sum(file.bytes for file in batch.files),
        },
        after={"entries": None, "backups": None, "bytes": None},
    )


@router.post("/history/prune", operation_id="historyPrune")
async def prune_history(request: Request, body: PruneIn) -> PlanOut | CleanupOut:
    """Dry-run or prune the batches older than the cut-off, with their backups."""
    settings = get_settings()
    _checked(settings)
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    plan = await plan_prune(
        sessions,
        trash=settings.trash_path,
        older_than_days=body.older_than_days,
        now=utcnow(),
    )
    token = plan_token(
        "maintenance.prune",
        {"olderThanDays": body.older_than_days},
        [TargetState(0, b.batch_id, b.entries, None) for b in plan.batches],
    )
    if body.dry_run:
        return _plan_out([_batch_item(b) for b in plan.batches], plan.refusals, token)
    require_plan_token(token, body.plan_token)
    await _require_idle(sessions)
    if not plan.batches:
        raise ValidationFailed("nothing to prune")
    async with AuditBatch(sessions) as batch:
        removed = await apply_prune(
            batch,
            plan,
            sessions=sessions,
            trash=settings.trash_path,
            older_than_days=body.older_than_days,
        )
    return CleanupOut(
        batch_id=batch.id,
        files=removed.files,
        bytes=removed.bytes,
        failed=removed.failed,
    )


@router.post("/trash/empty", operation_id="trashEmpty")
async def empty_trash(request: Request, body: EmptyTrashIn) -> PlanOut | CleanupOut:
    """Dry-run or delete the trash files no recorded change refers to."""
    settings = get_settings()
    _checked(settings)
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    files = await plan_empty(sessions, trash=settings.trash_path)
    token = plan_token(
        "maintenance.empty-trash",
        {},
        [TargetState(0, file.key, file.mtime_ns, None) for file in files],
    )
    if body.dry_run:
        items = [
            PlanItemOut(
                id=0,
                path=file.key,
                before={"bytes": file.bytes},
                after={"bytes": None},
            )
            for file in files
        ]
        return _plan_out(items, [], token)
    require_plan_token(token, body.plan_token)
    await _require_idle(sessions)
    if not files:
        raise ValidationFailed("the trash has nothing to remove")
    async with AuditBatch(sessions) as batch:
        removed = await apply_empty(batch, files, trash=settings.trash_path)
    return CleanupOut(
        batch_id=batch.id,
        files=removed.files,
        bytes=removed.bytes,
        failed=removed.failed,
    )
