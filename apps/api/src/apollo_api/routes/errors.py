"""The errors API: the tracks failing a check, from `track_check` alone (F11.2)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Request
from rn_forge.web import (
    DEFAULT_PAGE_SIZE_PARAM,
    DEFAULT_PAGE_TOKEN_PARAM,
    Page,
    clamp_page_size,
)

from apollo_api.index.actor import LibraryActor
from apollo_api.index.paging import (
    BeetsPageRequest,
    decode_page_token,
    encode_page_token,
)
from apollo_api.index.reads import TRACK_COUNT, page_members
from apollo_api.validation.library import Rule, rules_of
from apollo_api.workflows.checks import (
    ErrorOut,
    ErrorSummaryOut,
    errors_summary,
    failing,
)

router = APIRouter(prefix="/v1/errors", tags=["errors"])


@router.get("", operation_id="errorsList")
async def list_errors(
    request: Request,
    page_size: int | None = Query(
        None,
        alias=DEFAULT_PAGE_SIZE_PARAM,
        description="Requested page size. Above 500 it is clamped to 500.",
    ),
    page_token: str | None = Query(
        None,
        alias=DEFAULT_PAGE_TOKEN_PARAM,
        description="The previous page's `nextPageToken`. Absent for the first page.",
    ),
    q: str = Query(""),
    sort: str | None = Query(None),
    rule: Annotated[Rule | None, Query()] = None,
) -> Page[ErrorOut]:
    """List failing tracks matching a beets query and, optionally, a rule."""
    library: LibraryActor = request.app.state.library
    bound = f"rule={rule}\0{q}" if rule else q
    size = clamp_page_size(page_size, default=100, cap=500)
    offset = decode_page_token(page_token, bound, sort) if page_token is not None else 0
    # A sort also drops the ids no longer indexed, so there always is one.
    page = BeetsPageRequest(size=size, offset=offset, query=q, sort=sort or "id+")
    checks = await failing(request.app.state.sessions)
    members = [i for i, c in checks.items() if rule is None or rule in rules_of(c)]
    tracks, total = await library.run(lambda lib: page_members(lib, members, page))
    items = [
        ErrorOut(track=t, check=checks[t.id], rules=rules_of(checks[t.id]))
        for t in tracks
    ]
    end = offset + len(items)
    token = encode_page_token(end, bound, sort) if end < total else None
    return Page(items=items, next_page_token=token, total_size=total)


@router.get("/summary", operation_id="errorsSummary")
async def get_errors_summary(request: Request) -> ErrorSummaryOut:
    """Summarise the cached checks."""
    library: LibraryActor = request.app.state.library
    return await errors_summary(
        request.app.state.sessions, await TRACK_COUNT.get(library)
    )
