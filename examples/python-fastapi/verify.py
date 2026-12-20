import asyncio
import json
import os
from pathlib import Path

from oriel import Oriel, bucket, murmur3

vectors = json.loads((Path(__file__).parents[2] / "contracts/bucketing-vectors.json").read_text())["vectors"]
for v in vectors:
    assert murmur3(f"{v['experiment_id']}:{v['entity_id']}") == v["hash"], v
    assert bucket(v["experiment_id"], v["entity_id"]) == v["bucket"], v
print(f"python: {len(vectors)} vectors ok")


async def send() -> None:
    async with Oriel(os.environ["ORIEL_URL"], "dev-ingest-key") as client:
        client.track("example_python", anonymous_id="example", properties={"ok": True})


if os.getenv("ORIEL_URL"):
    from fastapi.testclient import TestClient

    from main import app

    asyncio.run(send())
    with TestClient(app) as http:
        assert http.get("/pricing?anonymous_id=example").json()["variant"] in ("control", "variant_b")
