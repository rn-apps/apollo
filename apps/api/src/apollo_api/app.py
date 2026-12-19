"""The ASGI application: `task api:dev` serves `app`.

The lifespan prepares the runtime tree, initialises logging to its `logs/`
directory, migrates `apollo.db` to head, opens it, starts the beets library
actor and the job worker once at startup, and closes them in reverse order. Request bodies are
limited to 25 MiB for artwork uploads.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Final

from fastapi import FastAPI
from rn_forge.commons import AppLogger
from rn_forge.fastapi import AppConfig, FastApiApp
from rn_forge.fastapi.problem import log_server_errors
from rn_forge.sqlalchemy.migrate import run_migrations
from rn_forge.web import ProblemRegistry, default_registry

from apollo_api.index.actor import open_library_actor
from apollo_api.jobs.worker import build_worker
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.errors import ApolloError
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from apollo_api.routes import router
from apollo_api.routes.events import router as events_router
from apollo_api.routes.jobs import router as jobs_router

MAX_BODY_BYTES: Final = 25 * 1024 * 1024

_LOG = AppLogger.get_logger("apollo")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Prepare the runtime tree, start logging, migrate apollo.db, open it, the library actor, and start the job worker."""
    settings = get_settings()
    prepare(settings)
    AppLogger.initialize(
        root_logger_name="apollo",
        level=logging.INFO,
        file=str(settings.logs_path / "apollo"),
        update_loggers={
            "beets": logging.WARNING,
            "uvicorn.access": logging.WARNING,
            "uvicorn.error": logging.INFO,
        },
        force_reconfigure=True,
    )
    _LOG.info("apollo started | state_dir={}", settings.state_dir.resolve())
    await asyncio.to_thread(
        run_migrations,
        SCRIPT_LOCATION,
        f"sqlite+aiosqlite:///{settings.apollo_db_path}",
    )
    engine, app.state.sessions = open_database(settings.apollo_db_path)
    app.state.library = open_library_actor(settings)
    app.state.jobs = build_worker(app.state.sessions, app.state.library, settings)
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


def create_app() -> FastApiApp:
    """Build the application, logging 5xx problems under the `apollo` logger."""
    return FastApiApp(
        AppConfig(
            registry=build_registry(),
            max_body_bytes=MAX_BODY_BYTES,
            log=log_server_errors(AppLogger.get_logger("apollo.http")),
        ),
        routers=(router, jobs_router, events_router),
        title="apollo",
        lifespan=lifespan,
    )


app = create_app()
