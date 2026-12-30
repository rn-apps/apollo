"""The field descriptors route: what a generated tag form needs (S5.2.1)."""

from __future__ import annotations

from fastapi import APIRouter

from apollo_api.index.fields import FIELD_DESCRIPTORS, FieldList

router = APIRouter(prefix="/v1/fields", tags=["fields"])


@router.get("")
async def list_fields() -> FieldList:
    """List every editable track field, in display order."""
    return FieldList(items=list(FIELD_DESCRIPTORS))
