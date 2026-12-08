"""Async SQLAlchemy engine/session — FastAPI dependency `get_db_session`."""

from __future__ import annotations

import asyncio
import os
from typing import Any, AsyncIterator, Awaitable, Callable

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from db.url import async_database_url

DATABASE_URL = async_database_url()  # postgresql+asyncpg://user:pass@host:5432/dbname

# Every round trip to the database costs its network latency (about 265 ms between the API and the database in
# production). pool_pre_ping added one more ("SELECT 1") before EVERY request; connections are instead replaced after
# DB_POOL_RECYCLE_SECONDS (180 by default), before a pooler or a firewall could drop them. DB_POOL_PRE_PING=true
# restores the ping where a host drops idle connections sooner.
POOL_PRE_PING = os.environ.get("DB_POOL_PRE_PING", "").strip().lower() in ("1", "true", "yes")
POOL_RECYCLE_SECONDS = int(os.environ.get("DB_POOL_RECYCLE_SECONDS", "180"))

# LIFO: the connection used last is handed out first. Its prepared statements and type codecs are already cached, where
# a FIFO pool would rotate through every connection, each paying extra round trips to prepare again.
engine = create_async_engine(
    DATABASE_URL,
    pool_pre_ping=POOL_PRE_PING,
    pool_recycle=POOL_RECYCLE_SECONDS,
    pool_use_lifo=True,
    future=True,
)
AsyncSessionLocal = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


async def get_db_session() -> AsyncIterator[AsyncSession]:
    """Commit-on-success / rollback-on-exception per request — the route handler
    is the transaction boundary, so repository functions just add/flush."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


READ_CONCURRENCY = 4  # parallel connections for one page's independent reads; the pool holds 5 (+10 overflow)


async def read_concurrently(
    *reads: Callable[[AsyncSession], Awaitable[Any]], limit: int = READ_CONCURRENCY
) -> list[Any]:
    """Run independent READ-ONLY repository calls at the same time, each in its own short session, so a page costs the
    latency of its slowest read instead of the sum of all of them. Never for writes: nothing is committed here."""
    gate = asyncio.Semaphore(limit)

    async def one(read: Callable[[AsyncSession], Awaitable[Any]]) -> Any:
        async with gate, AsyncSessionLocal() as session:
            return await read(session)

    return list(await asyncio.gather(*(one(read) for read in reads)))
