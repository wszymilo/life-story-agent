import json
from typing import Any

import asyncpg


class EventRepository:
    def __init__(self, pool: asyncpg.Pool):
        self.pool = pool

    async def fetch_by_id(self, event_id: str, user_id: str) -> dict[str, Any] | None:
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT * FROM events WHERE id = $1 AND user_id = $2",
                event_id, user_id,
            )
            return dict(row) if row else None

    async def fetch_by_ids(
        self, event_ids: list[str], user_id: str
    ) -> list[dict[str, Any]]:
        """Fetch Stories by id, scoped to their owner.

        Returns only rows owned by user_id; missing and foreign ids are simply
        absent from the result.
        """
        if not event_ids:
            return []
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                "SELECT * FROM events WHERE id = ANY($1::uuid[]) AND user_id = $2",
                event_ids,
                user_id,
            )
            return [dict(row) for row in rows]

    async def fetch_all_by_user(self, user_id: str) -> list[dict[str, Any]]:
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """SELECT * FROM events
                   WHERE user_id = $1
                   ORDER BY time_anchor_date, created_at""",
                user_id,
            )
            return [dict(r) for r in rows]

    async def create(self, data: dict[str, Any]) -> dict[str, Any]:
        columns = ", ".join(data.keys())
        placeholders = ", ".join(f"${i+1}" for i in range(len(data)))
        values = list(data.values())
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                f"INSERT INTO events ({columns}) VALUES ({placeholders}) RETURNING *",
                *values,
            )
            return dict(row)

    async def update(self, event_id: str, data: dict[str, Any]) -> None:
        if not data:
            return
        # NOTE: column names come from pydantic model_dump(exclude_unset=True)
        # or hardcoded dicts — keep them out of raw user input.
        sets = ", ".join(f"{k} = ${i+2}" for i, k in enumerate(data.keys()))
        values = list(data.values())
        async with self.pool.acquire() as conn:
            await conn.execute(
                f"UPDATE events SET {sets} WHERE id = $1",
                event_id, *values,
            )

    async def attach_narrative(
        self,
        event_id: str,
        user_id: str,
        data: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Attach a Narrative to an owned Draft Story exactly once.

        Stores the encrypted Title and Narrative plus Time Anchor and provenance,
        then marks the Story Complete. Returns the updated row, or None when no
        owned Draft Story without a Narrative matches.
        """
        source_event_ids = [str(source_id) for source_id in data["source_event_ids"]]
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                UPDATE events
                   SET title = $3,
                       summary = $4,
                       time_anchor = $5,
                       time_anchor_date = $6,
                       source_event_ids = $7,
                       status = 'complete',
                       updated_at = NOW()
                 WHERE id = $1
                   AND user_id = $2
                   AND status = 'draft'
                   AND summary IS NULL
                RETURNING *
                """,
                event_id,
                user_id,
                data["title"],
                data["summary"],
                data["time_anchor"],
                data["time_anchor_date"],
                json.dumps(source_event_ids),
            )
            return dict(row) if row else None

    async def delete(self, event_id: str) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute("DELETE FROM events WHERE id = $1", event_id)

    async def fetch_trace_id(self, event_id: str) -> str | None:
        async with self.pool.acquire() as conn:
            return await conn.fetchval(
                "SELECT trace_id FROM events WHERE id = $1",
                event_id,
            )
