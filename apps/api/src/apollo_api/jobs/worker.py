"""Apollo's job types, handler table and the kit's job worker wired to them."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from enum import StrEnum
from typing import Final, cast

from rn_forge.commons.runtime.commands import CommandRunner
from rn_forge.sqlalchemy.jobs import Handler, JobSnapshot, JobWorker
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.index.snapshot import invalidate_all
from apollo_api.jobs.apple import apple_stats, apple_sync
from apollo_api.jobs.audit import undo_job
from apollo_api.jobs.check import check, scan_then_check
from apollo_api.jobs.download import download
from apollo_api.jobs.edit import bulk_edit, relocate
from apollo_api.jobs.intake import intake
from apollo_api.jobs.media import artwork, replace, trim
from apollo_api.jobs.promote import inbox_promote
from apollo_api.media.ytdlp import Spawn, YtDlp
from apollo_api.platform.settings import Settings


class JobType(StrEnum):
    """Job types apollo runs; the keys of `JOB_SPECS`."""

    SCAN = "scan"
    RELOCATE = "relocate"
    BULK_EDIT = "bulk_edit"
    DOWNLOAD = "download"
    REPLACE = "replace"
    APPLE_SYNC = "apple_sync"
    INTAKE = "intake"
    ARTWORK = "artwork"
    CHECK = "check"
    APPLE_STATS = "apple_stats"
    TRIM = "trim"
    UNDO = "undo"
    INBOX_PROMOTE = "inbox_promote"


@dataclass(frozen=True)
class JobSpec:
    """How apollo runs one job type."""

    handler: Handler
    mutates_library: bool


#: Every job type apollo can run; features add their handlers here.
JOB_SPECS: Final[dict[JobType, JobSpec]] = {
    JobType.SCAN: JobSpec(scan_then_check, mutates_library=True),
    # It rewrites index attributes.
    JobType.CHECK: JobSpec(check, mutates_library=True),
    JobType.BULK_EDIT: JobSpec(bulk_edit, mutates_library=True),
    JobType.RELOCATE: JobSpec(relocate, mutates_library=True),
    JobType.ARTWORK: JobSpec(artwork, mutates_library=True),
    JobType.TRIM: JobSpec(trim, mutates_library=True),
    JobType.REPLACE: JobSpec(replace, mutates_library=True),
    JobType.UNDO: JobSpec(undo_job, mutates_library=True),
    JobType.INTAKE: JobSpec(intake, mutates_library=False),
    JobType.DOWNLOAD: JobSpec(download, mutates_library=False),
    JobType.INBOX_PROMOTE: JobSpec(inbox_promote, mutates_library=True),
    JobType.APPLE_STATS: JobSpec(apple_stats, mutates_library=False),
    JobType.APPLE_SYNC: JobSpec(apple_sync, mutates_library=False),
}


def _on_terminal(snapshot: JobSnapshot) -> None:
    """Drop the library snapshot after a job that mutates the library ends."""
    spec = JOB_SPECS.get(cast(JobType, snapshot.type))
    if spec is not None and spec.mutates_library:
        invalidate_all()


def build_worker(
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
    runner: CommandRunner,
    *,
    spawn: Spawn = asyncio.create_subprocess_exec,
) -> JobWorker:
    """Build the job worker over apollo's handlers, not yet started."""
    return JobWorker(
        sessions,
        {job_type: spec.handler for job_type, spec in JOB_SPECS.items()},
        resources={
            "library": library,
            "sessions": sessions,
            "music": MusicApp(runner),
            "runner": runner,
            "ytdlp": YtDlp(spawn),
        },
        on_terminal=_on_terminal,
        leftover_pending="hold",
        max_workers=4,
        history_limit=settings.job_history_limit,
    )
