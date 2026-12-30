"""Filename patterns: `<field>` tokens between literal separators."""

from __future__ import annotations

import re
from collections.abc import Sequence
from itertools import pairwise
from typing import Final

from apollo_api.index.fields import FIELD_DESCRIPTORS

type TagValue = str | int | bool | list[str] | None

KINDS: Final = {
    d.name: d.kind for d in FIELD_DESCRIPTORS if d.kind != "boolean" and not d.read_only
}

_SKIP: Final = "skip"

CANDIDATES: Final = (
    "<track> - <artist> - <title>",
    "<artist> - <album> - <title>",
    "<track> - <title>",
    "<track>. <title>",
    "<track> <title>",
    "<artist> - <title>",
    "<title> - <artist>",
)
CATCH_ALL: Final = "<title>"


def _field(token: str) -> str | None:
    """Return the field a token names, or `None` for a literal."""
    return token[1:-1] if re.fullmatch(r"<[^<>]*>", token) else None


def tokenize(pattern: str) -> list[str]:
    """Split a pattern into `<field>` tokens and literals; raise `ValueError`."""
    if not pattern:
        raise ValueError("Filename pattern cannot be empty")
    tokens = [part for part in re.split(r"(<[^<>]*>)", pattern) if part]
    names = [_field(token) for token in tokens]
    fields = [name for name in names if name is not None]
    if not fields:
        raise ValueError("Filename pattern must contain at least one field token")
    if any(a is not None and b is not None for a, b in pairwise(names)):
        raise ValueError("Filename pattern fields must have a literal separator")
    unknown = [name for name in fields if name not in KINDS and name != _SKIP]
    if unknown:
        raise ValueError(f"Fields are not editable: {', '.join(unknown)}")
    named = [name for name in fields if name != _SKIP]
    if len(named) != len(set(named)):
        raise ValueError("Filename pattern fields must be unique")
    return tokens


def _value(name: str, text: str) -> TagValue:
    if not text:
        raise ValueError(f"{name} is empty")
    match KINDS[name]:
        case "integer":
            if not re.fullmatch(r"[+-]?\d+", text):
                raise ValueError(f"{name} must be numeric")
            return int(text)
        case "list":
            return [text]
        case _:
            return text


def match(tokens: Sequence[str], stem: str) -> dict[str, TagValue]:
    """Read the tokens' fields from a file stem; raise `ValueError` if it does not fit."""
    values: dict[str, TagValue] = {}
    position = 0
    for index, token in enumerate(tokens):
        name = _field(token)
        if name is None:
            if index == 0:
                if not stem.startswith(token):
                    raise ValueError(f"Filename does not start with literal: '{token}'")
                position = len(token)
            continue
        literal = tokens[index + 1] if index + 1 < len(tokens) else ""
        if index + 2 < len(tokens):
            end = stem.find(literal, position)
        elif stem.endswith(literal) and len(stem) - len(literal) >= position:
            end = len(stem) - len(literal)
        else:
            end = -1
        if end < 0:
            raise ValueError(f"Filename does not contain separator: '{literal}'")
        if name != _SKIP:
            values[name] = _value(name, stem[position:end].strip())
        position = end + len(literal)
    return values


def _fits(tokens: Sequence[str], stem: str) -> bool:
    try:
        match(tokens, stem)
    except ValueError:
        return False
    return True


def suggest(stems: Sequence[str]) -> list[tuple[str, int]]:
    """Return the patterns that fit, best first, each with its count; `<title>` last."""

    def count(pattern: str) -> int:
        tokens = tokenize(pattern)
        return sum(_fits(tokens, stem) for stem in stems)

    fitted = [(pattern, count(pattern)) for pattern in CANDIDATES]
    ranked = sorted(
        (entry for entry in fitted if entry[1]),
        key=lambda entry: (-entry[1], -entry[0].count("<")),
    )
    return [*ranked, (CATCH_ALL, count(CATCH_ALL))]
