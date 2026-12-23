"""apollo.db: one async engine and its session factory (ADR-0021)."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Annotated

from fastapi import Depends, Request
from rn_forge.sqlalchemy import create_sqlite_engine
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker


def open_database(path: Path) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Open apollo.db with the kit's SQLite pragmas, and its one session factory."""
    engine = create_sqlite_engine(path)
    return engine, async_sessionmaker(engine, expire_on_commit=False)


async def session(request: Request) -> AsyncGenerator[AsyncSession]:
    """One session per request: commit on success, roll back on an exception."""
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    async with sessions() as db:
        try:
            yield db
        except BaseException:
            await db.rollback()
            raise
        await db.commit()


Session = Annotated[AsyncSession, Depends(session)]
