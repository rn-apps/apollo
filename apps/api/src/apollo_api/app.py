"""The ASGI application: `task api:dev` serves `app`.

The lifespan prepares the runtime tree, initialises logging to its `logs/`
directory, migrates `apollo.db` to head, opens it, starts the beets library
actor, probes the external tools and starts the job worker once at startup, and
closes them in reverse order. `/readyz` turns 200 once `apollo.db` and the
library actor are up. Request bodies are limited to 25 MiB for artwork uploads.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Final

from fastapi import FastAPI
from rn_forge.commons import AppLogger
from rn_forge.commons.logging.server import replace_server_access_log
from rn_forge.commons.runtime.commands import CommandRunner, SubprocessRunner
from rn_forge.commons.tracing import setup_tracing
from rn_forge.fastapi import AppConfig, FastApiApp
from rn_forge.sqlalchemy.migrate import run_migrations
from rn_forge.web import ProblemRegistry, default_registry
from sqlalchemy import text

from apollo_api.index.actor import open_library_actor
from apollo_api.jobs.worker import build_worker
from apollo_api.media.tools import probe_tools
from apollo_api.media.ytdlp import Spawn
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.errors import ApolloError
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from apollo_api.routes.albums import router as albums_router
from apollo_api.routes.annotations import router as annotations_router
from apollo_api.routes.apple import router as apple_router
from apollo_api.routes.audit import router as audit_router
from apollo_api.routes.dashboard import router as dashboard_router
from apollo_api.routes.errors import router as errors_router
from apollo_api.routes.events import router as events_router
from apollo_api.routes.facets import router as facets_router
from apollo_api.routes.fields import router as fields_router
from apollo_api.routes.inbox import router as inbox_router
from apollo_api.routes.intake import router as intake_router
from apollo_api.routes.jobs import router as jobs_router
from apollo_api.routes.maintenance import router as maintenance_router
from apollo_api.routes.playlists import router as playlists_router
from apollo_api.routes.proposals import router as proposals_router
from apollo_api.routes.relocate import router as relocate_router
from apollo_api.routes.settings import router as settings_router
from apollo_api.routes.status import router as status_router
from apollo_api.routes.tracks import router as tracks_router
from apollo_api.workflows.annotation_rows import refresh_no_split
from apollo_api.workflows.inbox import InboxFiles

MAX_BODY_BYTES: Final = 25 * 1024 * 1024

_LOG = AppLogger.get_logger("apollo")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Prepare the runtime tree, start logging, migrate apollo.db, open it, the library actor, and start the job worker."""
    settings = get_settings()
    prepare(settings)
    app.state.inbox = InboxFiles(settings.inbox_path)
    settings.initialize_logging(
        "apollo",
        file=str(settings.logs_path / "apollo"),
        update_loggers={"beets": logging.WARNING},
        force_reconfigure=True,
    )
    setup_tracing()
    replace_server_access_log()
    _LOG.info("apollo started | state_dir={}", settings.state_dir.resolve())
    await asyncio.to_thread(
        run_migrations,
        SCRIPT_LOCATION,
        f"sqlite+aiosqlite:///{settings.apollo_db_path}",
    )
    engine, app.state.sessions = open_database(settings.apollo_db_path)
    await refresh_no_split(app.state.sessions)
    app.state.library = open_library_actor(settings)
    app.state.tools = await asyncio.to_thread(probe_tools, app.state.runner)
    app.state.jobs = build_worker(
        app.state.sessions,
        app.state.library,
        settings,
        app.state.runner,
        spawn=app.state.spawn,
    )
    try:
        await app.state.jobs.start()
        yield
    finally:
        await app.state.jobs.close()
        app.state.library.close()
        await engine.dispose()


def build_registry() -> ProblemRegistry:
    """Map every `ApolloError` to its problem; call after all error modules import."""
    return default_registry(type_base="/problems/").register_hierarchy(ApolloError)


def create_app(
    runner: CommandRunner | None = None, spawn: Spawn | None = None
) -> FastApiApp:
    """Build the application."""

    async def db_ready() -> bool:
        sessions = getattr(application.state, "sessions", None)
        if sessions is None:
            return False
        async with sessions() as db:
            await db.execute(text("SELECT 1"))
        return True

    def actor_ready() -> bool:
        return getattr(application.state, "library", None) is not None

    application = FastApiApp(
        AppConfig(
            registry=build_registry(),
            max_body_bytes=MAX_BODY_BYTES,
            checks={"apollo-db": db_ready, "library-actor": actor_ready},
            required_checks=("apollo-db", "library-actor"),
        ),
        routers=(
            jobs_router,
            events_router,
            status_router,
            tracks_router,
            inbox_router,
            proposals_router,
            intake_router,
            fields_router,
            albums_router,
            facets_router,
            settings_router,
            audit_router,
            annotations_router,
            relocate_router,
            errors_router,
            playlists_router,
            dashboard_router,
            apple_router,
            maintenance_router,
        ),
        title="apollo",
        lifespan=lifespan,
    )
    application.state.runner = runner or SubprocessRunner()
    application.state.spawn = spawn or asyncio.create_subprocess_exec
    return application


app = create_app()
