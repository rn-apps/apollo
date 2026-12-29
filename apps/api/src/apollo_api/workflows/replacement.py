"""Put a prepared audio file in place of a current one, as one audited act."""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from beets.library import Library
from rn_forge.commons.fs.paths import PathUtils

from apollo_api.index.actor import LibraryActor
from apollo_api.index.mutations import reload_item
from apollo_api.media.files import restore_into
from apollo_api.media.trash import put, trash_path_for
from apollo_api.platform.models import AuditOp
from apollo_api.workflows.audit import AuditBatch


async def install(
    batch: AuditBatch,
    prepared: Path,
    current: Path,
    destination: Path,
    *,
    item_id: int | None,
    root: Path,
    trash: Path,
    library: LibraryActor,
    stamp: Mapping[str, Any],
) -> str | None:
    """Trash `current`, move `prepared` to `destination`; return why it failed.

    With an `item_id` the index is reloaded and stamped. A failure puts both
    files back.
    """
    backup = trash_path_for(current, batch.id, root=root, trash=trash)

    def swap(lib: Library | None) -> None:
        put(current, batch.id, root=root, trash=trash)
        moved = False
        try:
            restore_into(prepared, destination, root=root)
            moved = True
            if lib is not None:
                assert item_id is not None
                reload_item(lib, item_id, destination, stamp)
        except Exception:
            if moved:
                PathUtils.move_no_clobber(destination, prepared)
            PathUtils.move_no_clobber(backup, current)
            raise

    async with batch.step(
        AuditOp.FILE_REPLACE,
        item_id=item_id,
        path_before=str(current),
        path_after=str(destination),
        backup_path=str(backup),
    ) as step:
        if item_id is None:
            await asyncio.to_thread(swap, None)
        else:
            await library.run(swap)
    return step.error
