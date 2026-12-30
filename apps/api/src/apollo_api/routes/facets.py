"""The facet API: counted values of one field and the tracks carrying one value."""

from __future__ import annotations

from fastapi import APIRouter, Query, Request
from rn_forge.web import (
    DEFAULT_PAGE_SIZE_PARAM,
    DEFAULT_PAGE_TOKEN_PARAM,
    NotFound,
    Page,
    ValidationFailed,
    clamp_page_size,
)

from apollo_api.index.actor import LibraryActor
from apollo_api.index.albums import ALBUMS
from apollo_api.index.dto import TrackOut
from apollo_api.index.facets import (
    FACET_FIELDS,
    FACETS,
    LENGTHS,
    FacetOut,
    FacetSummaryOut,
    facet_out,
    facet_summary,
)
from apollo_api.index.paging import (
    BeetsPageRequest,
    decode_page_token,
    encode_page_token,
)
from apollo_api.index.reads import page_members

router = APIRouter(prefix="/v1/facets", tags=["facets"])


def _check_field(field: str) -> None:
    if field not in FACET_FIELDS:
        raise ValidationFailed("field {} is not a facet field", field)


@router.get("/{field}")
async def facets_get(
    request: Request,
    field: str,
    prefix: str = "",
    limit: int = Query(50, ge=1, le=500),
) -> FacetOut:
    """Return the counted values of one field, most common first."""
    _check_field(field)
    library: LibraryActor = request.app.state.library
    index = await FACETS[field].get(library)
    return facet_out(index, field, prefix, limit)


@router.get("/{field}/tracks", operation_id="facetTracksList")
async def facet_tracks_list(
    request: Request,
    field: str,
    value: str = Query(...),
    q: str = Query(""),
    sort: str | None = Query(None),
    page_size: int | None = Query(None, alias=DEFAULT_PAGE_SIZE_PARAM),
    page_token: str | None = Query(None, alias=DEFAULT_PAGE_TOKEN_PARAM),
) -> Page[TrackOut]:
    """Return the tracks carrying exactly one value of the field."""
    _check_field(field)
    library: LibraryActor = request.app.state.library
    bound = f"{field}\0{value}\0{q}"
    size = clamp_page_size(page_size, default=100, cap=500)
    offset = decode_page_token(page_token, bound, sort) if page_token is not None else 0
    members = (await FACETS[field].get(library)).members.get(value, ())
    req = BeetsPageRequest(size=size, offset=offset, query=q, sort=sort)
    items, total = await library.run(lambda lib: page_members(lib, members, req))
    end = offset + len(items)
    token = encode_page_token(end, bound, sort) if end < total else None
    return Page(items=items, next_page_token=token, total_size=total)


@router.get("/{field}/summary", operation_id="facetSummaryGet")
async def facet_summary_get(
    request: Request,
    field: str,
    value: str = Query(...),
) -> FacetSummaryOut:
    """Return the track count, album count and length of one value of the field."""
    _check_field(field)
    library: LibraryActor = request.app.state.library
    members = (await FACETS[field].get(library)).members.get(value)
    if members is None:
        raise NotFound("no track has {} {}", field, value)
    albums = await ALBUMS.get(library)
    lengths = await LENGTHS.get(library)
    return facet_summary(field, value, members, albums, lengths)
