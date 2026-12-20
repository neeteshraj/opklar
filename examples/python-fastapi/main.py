"""uvicorn main:app --port 8001"""

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from oriel import Oriel, bucket


@asynccontextmanager
async def lifespan(app: FastAPI):
    url = os.getenv("ORIEL_URL", "http://localhost:8080")
    async with Oriel(url, os.getenv("ORIEL_API_KEY", "dev-ingest-key")) as client:
        app.state.oriel = client
        yield


app = FastAPI(lifespan=lifespan)


@app.get("/pricing")
async def pricing(anonymous_id: str, request: Request):
    variant = "control" if bucket("exp_pricing_v2", anonymous_id) < 5000 else "variant_b"
    request.app.state.oriel.track(
        "$exposure", anonymous_id=anonymous_id, experiment_id="exp_pricing_v2", variant=variant
    )
    return {"variant": variant}
