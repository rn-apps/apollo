"""S1.5.4: snapshot cache."""

from __future__ import annotations

import asyncio
import threading
import time
from collections.abc import Iterator

import pytest
from rn_forge.commons import ThreadActor

from apollo_api.index.snapshot import Snapshot, invalidate_all


@pytest.fixture
def actor() -> Iterator[ThreadActor[object]]:
    thread_actor = ThreadActor(object, name="test")
    yield thread_actor
    thread_actor.close()


def _counting_build() -> tuple[Snapshot[int], list[int]]:
    counter: list[int] = []

    def build(_resource: object) -> int:
        time.sleep(0.05)
        counter.append(1)
        return len(counter)

    return Snapshot(build), counter


def test_s1_5_4_1_coalesced_rebuild(actor: ThreadActor[object]) -> None:
    snapshot, counter = _counting_build()

    async def run() -> tuple[list[int], int]:
        results = await asyncio.gather(*(snapshot.get(actor) for _ in range(10)))
        return list(results), await snapshot.get(actor)

    results, later = asyncio.run(run())
    assert results == [1] * 10
    assert later == 1
    assert len(counter) == 1


def test_s1_5_4_2_invalidate(actor: ThreadActor[object]) -> None:
    first, _ = _counting_build()
    second, _ = _counting_build()

    async def run() -> tuple[int, int, int, int]:
        before = (await first.get(actor), await second.get(actor))
        invalidate_all()
        return (*before, await first.get(actor), await second.get(actor))

    assert asyncio.run(run()) == (1, 1, 2, 2)


def test_s1_5_4_3_invalidate_during_build(actor: ThreadActor[object]) -> None:
    started = threading.Event()
    release = threading.Event()
    counter: list[int] = []

    def build(_resource: object) -> int:
        counter.append(1)
        number = len(counter)
        started.set()
        release.wait(5)
        return number

    snapshot: Snapshot[int] = Snapshot(build)

    async def run() -> tuple[int, int]:
        task = asyncio.create_task(snapshot.get(actor))
        while not started.is_set():
            await asyncio.sleep(0.005)
        snapshot.invalidate()
        release.set()
        first = await task
        return first, await snapshot.get(actor)

    assert asyncio.run(run()) == (1, 2)
