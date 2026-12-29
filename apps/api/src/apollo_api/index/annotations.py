"""The key an artist annotation is stored under (ADR-0010)."""

from __future__ import annotations

import re
import unicodedata


def annotation_key(value: str) -> str:
    """NFC-normalise, casefold and collapse the whitespace of a name."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value).casefold()).strip()
