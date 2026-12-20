"""Background batching client for SplitStream. Needs httpx."""

import asyncio
import logging
import uuid
from collections import deque
from datetime import datetime, timezone

import httpx

log = logging.getLogger("splitstream")
MASK = 0xFFFFFFFF
MAX_BATCH = 500
MAX_BUFFER = 10_000


def murmur3(text: str) -> int:
    """MurmurHash3_x86_32 with seed 0, over UTF-8."""

    def rotl(x: int, n: int) -> int:
        return ((x << n) | (x >> (32 - n))) & MASK

    def mix(k: int) -> int:
        return rotl(k * 0xCC9E2D51 & MASK, 15) * 0x1B873593 & MASK

    data = text.encode()
    tail = len(data) & ~3
    h = 0
    for i in range(0, tail, 4):
        h = (rotl(h ^ mix(int.from_bytes(data[i : i + 4], "little")), 13) * 5 + 0xE6546B64) & MASK
    h ^= mix(int.from_bytes(data[tail:], "little"))
    h ^= len(data)
    h = (h ^ (h >> 16)) * 0x85EBCA6B & MASK
    h = (h ^ (h >> 13)) * 0xC2B2AE35 & MASK
    return h ^ (h >> 16)


def bucket(experiment_id: str, entity_id: str) -> int:
    """Stable bucket 0..9999. For a 50/50 test: "control" if bucket(...) < 5000 else "variant_b"."""
    return murmur3(f"{experiment_id}:{entity_id}") % 10_000


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class SplitStream:
    """Use as `async with SplitStream(url, key) as client`. Leaving the block sends what is left."""

    def __init__(self, url: str, api_key: str, interval: float = 1.0):
        self._http = httpx.AsyncClient(base_url=url, headers={"x-api-key": api_key}, timeout=10)
        self._interval = interval
        # A full deque drops its oldest events instead of exhausting memory.
        self._buffer: deque[dict] = deque(maxlen=MAX_BUFFER)
        self._stopping = asyncio.Event()

    async def __aenter__(self) -> "SplitStream":
        self._task = asyncio.create_task(self._run())
        return self

    async def __aexit__(self, *_: object) -> None:
        self._stopping.set()
        await self._task
        await self._http.aclose()

    def track(self, event_name: str, **fields: object) -> None:
        """Never blocks. Fields: anonymous_id, user_id, experiment_id, variant, properties."""
        self._buffer.append({"event_id": str(uuid.uuid4()), "event_name": event_name, "timestamp": _now(), **fields})

    async def _run(self) -> None:
        failures = 0
        while True:
            try:
                await asyncio.wait_for(self._stopping.wait(), min(self._interval * 2**failures, 30))
            except TimeoutError:
                pass
            failures = 0 if await self._drain() else min(failures + 1, 10)
            # Checked last, so closing always gets one final drain.
            if self._stopping.is_set():
                if self._buffer:
                    log.warning("unreachable at shutdown, %d events lost", len(self._buffer))
                return

    async def _drain(self) -> bool:
        while self._buffer:
            events = [self._buffer.popleft() for _ in range(min(MAX_BATCH, len(self._buffer)))]
            if not await self._send(events):
                # Same event_ids on the retry, so nothing is counted twice.
                room = MAX_BUFFER - len(self._buffer)
                self._buffer.extendleft(reversed(events[-room:] if room else []))
                return False
        return True

    async def _send(self, events: list[dict]) -> bool:
        """False means "try again later"."""
        try:
            res = await self._http.post(
                "/v1/events/batch", json={"batch_id": str(uuid.uuid4()), "sent_at": _now(), "events": events}
            )
        except httpx.HTTPError:
            return False
        if res.status_code in (401, 429) or res.status_code >= 500:
            return False
        if res.status_code != 202:
            log.error("batch refused (%s): %s", res.status_code, res.text)
        return True
