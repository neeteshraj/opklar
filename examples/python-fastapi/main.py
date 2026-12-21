"""The catalog service of the example shop: products, stock, and a pricing experiment.

Products are cached in Redis. Traced with OpenTelemetry's zero-code instrumentation, which wraps FastAPI,
the Redis client and the logging module:
    opentelemetry-instrument uvicorn main:app --port 8000
"""

import asyncio
import json
import logging
import os
import random
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from opentelemetry import trace
from pydantic import BaseModel
from redis import asyncio as aioredis

from oriel import Oriel, bucket

log = logging.getLogger("catalog")
log.setLevel(logging.INFO)
tracer = trace.get_tracer("catalog")

PRODUCTS = {
    "p1": {"id": "p1", "name": "Mechanical keyboard", "price": 129},
    "p2": {"id": "p2", "name": "Noise-cancelling headphones", "price": 249},
    "p3": {"id": "p3", "name": "USB-C dock", "price": 89},
    "p4": {"id": "p4", "name": "4K monitor", "price": 399},
}
STOCK = {pid: 200 for pid in PRODUCTS}
cache = aioredis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379"))


async def cached(key: str, load, ttl: int = 20):
    """Read through the cache: a hit skips the database; if Redis is down, the database answers alone."""
    try:
        hit = await cache.get(key)
        if hit is not None:
            return json.loads(hit)
    except aioredis.RedisError as err:
        log.warning("cache unavailable: %s", err)
        return await load()
    value = await load()
    try:
        await cache.set(key, json.dumps(value), ex=ttl)
    except aioredis.RedisError:
        pass
    return value


@asynccontextmanager
async def lifespan(app: FastAPI):
    url = os.getenv("ORIEL_URL", "http://localhost:8080")
    async with Oriel(url, os.getenv("ORIEL_API_KEY", "dev-ingest-key")) as client:
        app.state.oriel = client
        yield


app = FastAPI(lifespan=lifespan)


async def query(statement: str, table: str) -> None:
    """A database call: a client span with the attributes OpenTelemetry defines for databases."""
    attributes = {"db.system.name": "postgresql", "db.query.text": statement, "db.collection.name": table, "server.address": "catalog-db"}
    with tracer.start_as_current_span(f"SELECT {table}", kind=trace.SpanKind.CLIENT, attributes=attributes):
        await asyncio.sleep(random.uniform(0.002, 0.02))


@app.get("/products")
async def products():
    async def load():
        await query("SELECT id, name, price FROM products WHERE active", "products")
        return list(PRODUCTS.values())

    return await cached("products", load)


@app.get("/products/{product_id}")
async def product(product_id: str):
    if product_id not in PRODUCTS:
        await query("SELECT * FROM products WHERE id = $1", "products")
        log.warning("product %s not found", product_id)
        raise HTTPException(404, "no such product")

    async def load():
        await query("SELECT * FROM products WHERE id = $1", "products")
        return {**PRODUCTS[product_id], "stock": STOCK[product_id]}

    return await cached(f"product:{product_id}", load)


class Reservation(BaseModel):
    product_id: str
    quantity: int


@app.post("/stock/reserve")
async def reserve(r: Reservation):
    with tracer.start_as_current_span("UPDATE stock", kind=trace.SpanKind.CLIENT, attributes={"db.system.name": "postgresql", "db.collection.name": "stock", "db.query.text": "UPDATE stock SET count = count - $1 WHERE product_id = $2", "server.address": "catalog-db"}):
        await asyncio.sleep(random.uniform(0.005, 0.03))
        # Now and then the row is locked by another order for too long.
        if random.random() < 0.02:
            log.error("stock lock timed out for %s", r.product_id)
            raise HTTPException(503, "stock is busy; try again")
    if STOCK.get(r.product_id, 0) < r.quantity:
        log.warning("out of stock: %s", r.product_id)
        raise HTTPException(409, "out of stock")
    STOCK[r.product_id] -= r.quantity
    await cache.delete(f"product:{r.product_id}")  # its stock changed
    if STOCK[r.product_id] < 20:
        STOCK[r.product_id] += 200
        log.info("restocked %s", r.product_id)
    return {"product_id": r.product_id, "left": STOCK[r.product_id]}


@app.get("/pricing")
async def pricing(anonymous_id: str, request: Request):
    """An experiment: which price page this visitor sees, recorded as an exposure event."""
    variant = "control" if bucket("exp_pricing_v2", anonymous_id) < 5000 else "variant_b"
    request.app.state.oriel.track(
        "$exposure", anonymous_id=anonymous_id, experiment_id="exp_pricing_v2", variant=variant
    )
    return {"variant": variant}
