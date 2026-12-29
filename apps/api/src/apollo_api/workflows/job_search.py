"""The job list's query `q` (S12.5.7)."""

from __future__ import annotations

import re
import shlex
from collections.abc import Collection
from datetime import date, datetime, timedelta
from typing import Any, Final

from rn_forge.sqlalchemy.jobs import Job, JobState
from sqlalchemy import ColumnElement, or_

from apollo_api.platform.errors import InvalidQueryError

_TERM: Final = re.compile(r"^(type|status|error|queued|started):(.*)$", re.DOTALL)
_DAY: Final = re.compile(r"\d{4}-\d{2}-\d{2}")


def job_filters(q: str, types: Collection[str]) -> list[ColumnElement[bool]]:
    """Return the conditions `q` puts on the job list, all of which must hold."""
    try:
        tokens = shlex.split(q)
    except ValueError as error:
        raise InvalidQueryError(f"query {q} has an open quote") from error
    return [_filter(token, types) for token in tokens]


def _filter(token: str, types: Collection[str]) -> ColumnElement[bool]:
    """Return one token's condition: a field's term, else a word to find."""
    match = _TERM.match(token)
    if match is None:
        return or_(
            Job.type.icontains(token, autoescape=True),
            Job.error.icontains(token, autoescape=True),
        )
    field, value = match[1], match[2].replace("\\:", ":")
    bad = InvalidQueryError(f"query term {token} is not valid")
    if not value:
        raise bad
    if field == "type":
        if value not in types:
            raise bad
        return Job.type == value
    if field == "status":
        if value not in set(JobState):
            raise bad
        return Job.state == JobState(value)
    if field == "error":
        return Job.error.icontains(value, autoescape=True)
    column: Any = Job.created_at if field == "queued" else Job.started_at
    first, dots, last = value.partition("..")
    if not dots:
        last = first
    if not first and not last:
        raise bad
    try:
        bounds: list[ColumnElement[bool]] = []
        if first:
            bounds.append(column >= _start(_day(first)))
        if last:
            bounds.append(column < _start(_day(last) + timedelta(days=1)))
    except (ValueError, OverflowError) as error:
        raise bad from error
    return bounds[0] if len(bounds) == 1 else bounds[0] & bounds[1]


def _day(text: str) -> date:
    """Read a `YYYY-MM-DD` date; `ValueError` when it is not one."""
    if not _DAY.fullmatch(text):
        raise ValueError(text)
    return date.fromisoformat(text)


def _start(day: date) -> datetime:
    """Return the instant the day starts, in the server's local time."""
    return datetime(day.year, day.month, day.day).astimezone()
