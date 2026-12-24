"""Background batching client for Opklar. Needs httpx."""

import asyncio
import logging
import uuid
from collections import deque
from datetime import datetime, timezone

import httpx

log = logging.getLogger("opklar")
MAX_BATCH = 500
MAX_BUFFER = 10_000


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Opklar:
    """Use as `async with Opklar(url, key) as client`. Leaving the block sends what is left."""

    def __init__(self, url: str, api_key: str, interval: float = 1.0):
        self._http = httpx.AsyncClient(base_url=url, headers={"x-api-key": api_key}, timeout=10)
        self._interval = interval
        # A full deque drops its oldest events instead of exhausting memory.
        self._buffer: deque[dict] = deque(maxlen=MAX_BUFFER)
        self._stopping = asyncio.Event()

    async def __aenter__(self) -> "Opklar":
        self._task = asyncio.create_task(self._run())
        return self

    async def __aexit__(self, *_: object) -> None:
        self._stopping.set()
        await self._task
        await self._http.aclose()

    def track(self, event_name: str, **fields: object) -> None:
        """Never blocks. Fields: anonymous_id, user_id, properties."""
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
