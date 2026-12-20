import asyncio
import json
import os
from pathlib import Path

from splitstream import SplitStream, bucket, murmur3

vectors = json.loads((Path(__file__).parents[2] / "contracts/bucketing-vectors.json").read_text())["vectors"]
for v in vectors:
    assert murmur3(f"{v['experiment_id']}:{v['entity_id']}") == v["hash"], v
    assert bucket(v["experiment_id"], v["entity_id"]) == v["bucket"], v
print(f"python: {len(vectors)} vectors ok")


async def send() -> None:
    async with SplitStream(os.environ["SPLITSTREAM_URL"], "dev-ingest-key") as client:
        client.track("example_python", anonymous_id="example", properties={"ok": True})


if os.getenv("SPLITSTREAM_URL"):
    from fastapi.testclient import TestClient

    from main import app

    asyncio.run(send())
    with TestClient(app) as http:
        assert http.get("/pricing?anonymous_id=example").json()["variant"] in ("control", "variant_b")
