"""S2.9.2: a job's progress note separates thousands."""

from __future__ import annotations

import re
from pathlib import Path

import apollo_api.jobs
from apollo_api.jobs.notes import progress_note

_BARE = re.compile(r"""\bf(["'])(?:(?!\1).)*\{[^{}]*\} of \{""")


def test_s2_9_2_1_progress_note() -> None:
    assert progress_note(12338, 12338) == "12,338 of 12,338"
    assert progress_note(0, 3) == "0 of 3"
    jobs = Path(apollo_api.jobs.__file__).parent
    offenders = [
        path.name
        for path in jobs.glob("*.py")
        if path.name != "notes.py" and _BARE.search(path.read_text())
    ]
    assert offenders == []
