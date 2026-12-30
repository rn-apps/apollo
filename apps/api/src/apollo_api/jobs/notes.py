"""The text of a job's progress note."""

from __future__ import annotations


def progress_note(done: int, total: int) -> str:
    """How far a job is, with thousands separated: "1,000 of 12,338"."""
    return f"{done:,} of {total:,}"
