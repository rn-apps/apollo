"""The settings route: the resolved settings, read-only (S12.3.1)."""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import APIRouter
from rn_forge.web import WireModel

from apollo_api.platform.runtime import beets_config
from apollo_api.platform.settings import Settings, get_settings

router = APIRouter(prefix="/v1/settings", tags=["settings"])


class SettingsPathsOut(WireModel):
    """Each derived path of the settings, resolved."""

    config: str
    beets_db: str
    apollo_db: str
    backups: str
    logs: str
    inbox: str
    trash: str
    cache: str
    work: str
    reports: str


class SettingsOut(WireModel):
    """The resolved settings the settings page shows."""

    state_dir: str
    library_root: str
    music_xml_path: str | None
    bind_host: str
    apple_relocation_verified: bool
    job_history_limit: int
    paths: SettingsPathsOut
    path_template: str


def _resolved(path: Path) -> str:
    return str(path.expanduser().resolve())


def settings_out(settings: Settings) -> SettingsOut:
    """Build the settings payload."""
    return SettingsOut(
        state_dir=_resolved(settings.state_dir),
        library_root=_resolved(settings.library_root),
        music_xml_path=(
            None
            if settings.music_xml_path is None
            else _resolved(settings.music_xml_path)
        ),
        bind_host=settings.bind_host,
        apple_relocation_verified=settings.apple_relocation_verified,
        job_history_limit=settings.job_history_limit,
        paths=SettingsPathsOut(
            config=_resolved(settings.config_path),
            beets_db=_resolved(settings.beets_db_path),
            apollo_db=_resolved(settings.apollo_db_path),
            backups=_resolved(settings.backups_path),
            logs=_resolved(settings.logs_path),
            inbox=_resolved(settings.inbox_path),
            trash=_resolved(settings.trash_path),
            cache=_resolved(settings.cache_path),
            work=_resolved(settings.work_path),
            reports=_resolved(settings.reports_path),
        ),
        path_template=beets_config(settings)["paths"]["default"],
    )


@router.get("", operation_id="settingsGet")
async def read_settings() -> SettingsOut:
    """Return the resolved settings; they are changed in the environment and need a restart."""
    return await asyncio.to_thread(settings_out, get_settings())
