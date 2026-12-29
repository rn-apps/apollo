"""Audited annotation writes: following moves, listing orphans and relinking."""

from __future__ import annotations

from collections.abc import Sequence
from difflib import SequenceMatcher
from pathlib import Path
from typing import Final, Literal, NamedTuple, TypedDict

from beets.library import Library
from rn_forge.web import NotFound, ValidationFailed, WireModel
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.index.actor import LibraryActor
from apollo_api.index.annotations import album_key, annotation_key
from apollo_api.index.facets import split_artists
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.annotation_rows import (
    GROUP_TYPES,
    KEY_COLUMNS,
    Kind,
    Row,
    display_name,
    label,
    load_row,
    load_rows,
    ref,
    refresh_no_split,
    replace_row,
)
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.plans import PlanItemOut, RefusalOut, TagValue

type Strategy = Literal["keep_target", "keep_source", "merge"]
type Change = tuple[Row, Row | None]

#: The columns that say what a row is about; the rest are the user's to edit.
_IDENTITY: Final = frozenset(
    {"key", "display_name", "album_key", "albumartist", "album"}
)


class CurrentKeys(TypedDict):
    """The keys the library's tracks carry, each with its names."""

    artist: dict[str, str]
    album: dict[str, tuple[str, str]]


class SuggestionOut(WireModel):
    """A current name close to an orphan's."""

    key: str
    name: str
    score: float
    annotated: bool


class OrphanOut(WireModel):
    """An annotation that matches nothing in the library."""

    kind: Kind
    key: str
    name: str
    annotation: dict[str, TagValue]
    suggestions: list[SuggestionOut]


class RelinkPlan(NamedTuple):
    """The changes a relink makes, in apply order, and the rows it was planned on."""

    changes: list[Change]
    refusals: list[RefusalOut]
    source: Row
    target: Row | None


async def change_row(
    batch: AuditBatch,
    *,
    sessions: async_sessionmaker[AsyncSession],
    kind: Kind,
    before: Row | None,
    after: Row | None,
) -> str | None:
    """Replace one row as an audited step; return why it failed, or None."""
    column = KEY_COLUMNS[kind]
    old = None if before is None else str(before[column])
    new = None if after is None else str(after[column])
    key = old if old is not None else str(new)
    async with batch.step(
        AuditOp.ANNOTATION_WRITE,
        path_before=ref(kind, key),
        path_after=ref(kind, new if new is not None else key),
        tags_before=before,
        tags_after=after,
    ) as step:
        await replace_row(sessions, kind, remove=old, add=after)
    if kind == "artist":
        await refresh_no_split(sessions)
    return step.error


def _renames(applied: Sequence[PlanItemOut]) -> dict[str, dict[str, str]]:
    """Map each old artist key to the new keys and names the items propose for it."""
    proposed: dict[str, dict[str, str]] = {}
    for item in applied:
        for field in ("albumartist", "artist"):
            before, after = item.before.get(field), item.after.get(field)
            if not (isinstance(before, str) and isinstance(after, str)):
                continue
            if not (before and after):
                continue
            pairs = [(before, after)]
            if field == "artist":
                olds, news = split_artists(before), split_artists(after)
                if len(olds) == len(news):
                    pairs += zip(olds, news, strict=True)
            for old, new in pairs:
                old_key, new_key = annotation_key(old), annotation_key(new)
                if old_key != new_key:
                    proposed.setdefault(old_key, {})[new_key] = new.strip()
    return proposed


def _folder_moves(applied: Sequence[PlanItemOut], root: Path) -> dict[str, str]:
    """Map each old album key to the one new key the items' moves propose for it."""
    proposed: dict[str, set[str]] = {}
    for item in applied:
        if item.relocation is None:
            continue
        old = album_key(Path(item.relocation.source), root)
        new = album_key(Path(item.relocation.destination), root)
        if old is not None and new is not None and old != new:
            proposed.setdefault(old, set()).add(new)
    return {old: news.pop() for old, news in proposed.items() if len(news) == 1}


def _keys(lib: Library, root: Path) -> CurrentKeys:
    """Read the key of every artist name and album folder that a track carries."""
    keys: CurrentKeys = {"artist": {}, "album": {}}
    for item in lib.items():
        albumartist = str(item.get("albumartist") or "")
        artist = str(item.get("artist") or "")
        for name in (albumartist, artist, *split_artists(artist)):
            if key := annotation_key(name):
                keys["artist"].setdefault(key, name.strip())
        folder = album_key(item.filepath, root)
        if folder is not None:
            keys["album"][folder] = (albumartist, str(item.get("album") or ""))
    return keys


async def current_keys(library: LibraryActor, settings: Settings) -> CurrentKeys:
    """Return the artist and album keys the library's tracks carry now."""
    root = settings.library_root.expanduser().resolve()
    return await library.run(lambda lib: _keys(lib, root))


async def _follow_folders(
    batch: AuditBatch,
    applied: Sequence[PlanItemOut],
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
) -> None:
    """Move the annotation of each album folder the edit left without a track."""
    root = settings.library_root.expanduser().resolve()
    moves = [
        (row, new_key)
        for old_key, new_key in _folder_moves(applied, root).items()
        if (row := await load_row(sessions, "album", old_key)) is not None
    ]
    if not moves:
        return
    folders = (await current_keys(library, settings))["album"]
    for row, new_key in moves:
        if row["album_key"] in folders:
            continue
        if await load_row(sessions, "album", new_key) is not None:
            continue
        albumartist, album = folders[new_key]
        await change_row(
            batch,
            sessions=sessions,
            kind="album",
            before=row,
            after={
                **row,
                "album_key": new_key,
                "albumartist": albumartist,
                "album": album,
            },
        )


async def follow_renames(
    batch: AuditBatch,
    applied: Sequence[PlanItemOut],
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
) -> None:
    """Move the annotation of each artist name or album folder the edit emptied."""
    moves = [
        (row, *next(iter(targets.items())))
        for old_key, targets in _renames(applied).items()
        if len(targets) == 1
        and (row := await load_row(sessions, "artist", old_key)) is not None
    ]
    # Reading every track is slow; most edits rename no annotated artist.
    carried = (await current_keys(library, settings))["artist"] if moves else {}
    for row, new_key, new_name in moves:
        if row["key"] in carried:
            continue
        if await load_row(sessions, "artist", new_key) is not None:
            continue
        await change_row(
            batch,
            sessions=sessions,
            kind="artist",
            before=row,
            after={**row, "key": new_key, "display_name": new_name},
        )
    await _follow_folders(
        batch, applied, sessions=sessions, library=library, settings=settings
    )


def _is_empty(column: str, value: TagValue) -> bool:
    return value in (None, "", False) or (
        column == "artist_type" and value == "unknown"
    )


def _names(kind: Kind, key: str, keys: CurrentKeys) -> Row:
    """Return the name columns a row keyed `key` takes."""
    if kind == "artist":
        return {"display_name": keys["artist"][key]}
    albumartist, album = keys["album"][key]
    return {"albumartist": albumartist, "album": album}


def _suggestions(
    key: str, candidates: dict[str, str], annotated: set[str]
) -> list[SuggestionOut]:
    """Return the five candidates whose keys are closest to `key`, best first."""
    scored = sorted(
        (-SequenceMatcher(None, key, candidate).ratio(), candidate)
        for candidate in candidates
    )
    return [
        SuggestionOut(
            key=candidate,
            name=candidates[candidate],
            score=-score,
            annotated=candidate in annotated,
        )
        for score, candidate in scored[:5]
    ]


def _orphans_of(kind: Kind, rows: list[Row], keys: CurrentKeys) -> list[OrphanOut]:
    """List the rows of one kind that no current key matches, by name."""
    column = KEY_COLUMNS[kind]
    annotated = {str(row[column]) for row in rows}
    candidates = {
        key: display_name(kind, _names(kind, key, keys)) for key in keys[kind]
    }
    lost = [row for row in rows if row[column] not in candidates]
    return [
        OrphanOut(
            kind=kind,
            key=str(row[column]),
            name=display_name(kind, row),
            annotation={
                name: value
                for name, value in row.items()
                if name not in _IDENTITY and not _is_empty(name, value)
            },
            suggestions=_suggestions(str(row[column]), candidates, annotated),
        )
        for row in sorted(lost, key=lambda row: display_name(kind, row).casefold())
    ]


async def orphans(
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
) -> list[OrphanOut]:
    """List the annotations no track matches: artists then albums, each by name."""
    keys = await current_keys(library, settings)
    artists = _orphans_of("artist", await load_rows(sessions, "artist"), keys)
    albums = _orphans_of("album", await load_rows(sessions, "album"), keys)
    return artists + albums


def _merged(source: Row, target: Row) -> Row:
    """Fill only the target's empty fields from the source."""
    merged: Row = {
        name: source[name]
        if name not in _IDENTITY and _is_empty(name, value)
        else value
        for name, value in target.items()
    }
    if merged.get("artist_type") in GROUP_TYPES:
        merged["no_split"] = True
    return merged


async def plan_relink(
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
    *,
    kind: Kind,
    from_key: str,
    to_key: str,
    strategy: Strategy | None,
) -> RelinkPlan:
    """Plan moving the annotation at `from_key` onto the current key `to_key`."""
    source = await load_row(sessions, kind, from_key)
    if source is None:
        raise NotFound("{} annotation {} not found", kind, from_key)
    keys = await current_keys(library, settings)
    if to_key == from_key or to_key not in keys[kind]:
        raise ValidationFailed("{} is not another {} in the library", to_key, kind)
    target = await load_row(sessions, kind, to_key)
    moved: Row = {**source, KEY_COLUMNS[kind]: to_key, **_names(kind, to_key, keys)}
    changes: list[Change] = []
    refusals: list[RefusalOut] = []
    if target is None:
        changes = [(source, moved)]
    elif strategy == "keep_target":
        changes = [(source, None)]
    elif strategy == "keep_source":
        changes = [(target, None), (source, moved)]
    elif strategy == "merge":
        changes = [(source, None), (target, _merged(source, target))]
    else:
        message = f"{label(kind, target)} already has an annotation"
        refusals = [RefusalOut(id=0, code="target-exists", message=message)]
    return RelinkPlan(changes, refusals, source, target)
