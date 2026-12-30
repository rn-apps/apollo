"""Editable track field descriptors for generated forms (S5.2.1)."""

from __future__ import annotations

from typing import Final, Literal

from rn_forge.web import WireModel

FieldKind = Literal["text", "integer", "boolean", "list"]
FieldGroup = Literal["identity", "credits", "release", "classification", "content"]


class FieldDescriptor(WireModel):
    """Rendering and safety metadata for one editable track field."""

    name: str
    label: str
    kind: FieldKind
    group: FieldGroup
    order: int
    facet: str | None = None
    affects_path: bool = False
    help: str | None = None
    read_only: bool = False


class FieldList(WireModel):
    """Every editable field, in display order."""

    items: list[FieldDescriptor]


FIELD_DESCRIPTORS: Final[tuple[FieldDescriptor, ...]] = (
    FieldDescriptor(
        name="title",
        label="Title",
        kind="text",
        group="identity",
        order=10,
        affects_path=True,
    ),
    FieldDescriptor(
        name="album",
        label="Album",
        kind="text",
        group="identity",
        order=20,
        facet="album",
        affects_path=True,
    ),
    FieldDescriptor(
        name="albumartist",
        label="Album artist",
        kind="text",
        group="identity",
        order=30,
        facet="albumartist",
        affects_path=True,
    ),
    FieldDescriptor(
        name="artist",
        label="Artists",
        kind="text",
        group="identity",
        order=40,
        facet="artist",
    ),
    FieldDescriptor(
        name="composers",
        label="Composers",
        kind="list",
        group="credits",
        order=90,
        facet="composers",
    ),
    FieldDescriptor(
        name="lyricists",
        label="Lyricists",
        kind="list",
        group="credits",
        order=110,
        facet="lyricists",
    ),
    FieldDescriptor(
        name="year", label="Year", kind="integer", group="release", order=150
    ),
    FieldDescriptor(
        name="track", label="Track", kind="integer", group="release", order=160
    ),
    FieldDescriptor(
        name="tracktotal",
        label="Track total",
        kind="integer",
        group="release",
        order=170,
    ),
    FieldDescriptor(
        name="disc",
        label="Disc",
        kind="integer",
        group="release",
        order=180,
        affects_path=True,
    ),
    FieldDescriptor(
        name="disctotal", label="Disc total", kind="integer", group="release", order=190
    ),
    FieldDescriptor(
        name="comp", label="Compilation", kind="boolean", group="release", order=200
    ),
    FieldDescriptor(
        name="genres",
        label="Genres",
        kind="list",
        group="classification",
        order=220,
        facet="genres",
        affects_path=True,
    ),
    FieldDescriptor(
        name="language",
        label="Language",
        kind="text",
        group="classification",
        order=230,
        facet="language",
    ),
    FieldDescriptor(
        name="grouping",
        label="Grouping",
        kind="text",
        group="classification",
        order=240,
        facet="grouping",
    ),
    FieldDescriptor(
        name="mood",
        label="Mood",
        kind="text",
        group="classification",
        order=250,
        facet="mood",
    ),
    FieldDescriptor(
        name="labels",
        label="Labels",
        kind="list",
        group="classification",
        order=260,
        facet="labels",
    ),
    FieldDescriptor(
        name="legacy_id", label="Legacy ID", kind="text", group="content", order=290
    ),
)
