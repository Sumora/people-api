"""The events that were collected and checked for everybody, and which of them could fit one seller.

Pool("events.db")     keeps them in one file of SQLite, for your own machine. The hosted API keeps the same rows in its own database (api/src/events.ts)
fitting(...)          by code alone: country, size, trade, and what the event brings"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
from collections.abc import Iterable, Sequence
from datetime import date, timedelta
from typing import Any

from signal_finder.days import today

from . import trades
from .events import Event, Story
from .question import Selling

MOST_SHOWN = 40  # events that go before the model
KEPT_DAYS = 30
_DAY = 86_400


def fitting(selling: Selling, events: Iterable[Event], since: date, most: int = MOST_SHOWN) -> list[Event]:
    """The best of the pool for this seller, each company once. The same events and the same seller give the same list."""
    best: dict[str, tuple[float, Event]] = {}
    events = list(events)
    moved = {one.website for one in events if one.kind == "expansion" and _is_open(one)}
    for one in events:
        points = _points(selling, one, since, one.website in moved)
        if points > 0 and points > best.get(one.website, (0.0, one))[0]:
            best[one.website] = (points, one)
    ranked = sorted(best.values(), key=lambda it: (-it[0], it[1].day, it[1].id))
    return [one for _, one in ranked[:most]]


def _points(selling: Selling, one: Event, since: date, moved: bool = False) -> float:
    """Zero for whoever cannot be a customer now."""
    lands = selling.lands
    comes_by = bool(selling.homes and selling.needs and selling.needs[0] in trades.ON_THE_SPOT)
    if comes_by and not 0 < len(lands) <= 5:
        lands = selling.homes  # "all of Europe" or "worldwide", says a builder: it is where it has people
    # A new plant abroad needs its people and builders there.
    here = {one.where or one.land} if one.kind == "expansion" else {one.land, one.where}
    if one.date < since or (lands and not here & set(lands)):
        return 0
    if one.size == "giant" and "giant" not in selling.sizes:
        return 0
    if one.kind == "launch" and "launch" not in selling.kinds:
        return 0
    if one.kind == "leadership" and not _is_post(one.post, selling.posts):
        return 0
    usual, points = one.usual, 0.0
    for at, need in enumerate(selling.needs):
        main = at == 0
        if need == "brand and website" and one.kind == "rebrand":
            continue  # somebody has made the new look
        if need in _BEFORE and (moved or _is_open(one)):
            continue
        if need in _ADVICE and one.kind == "approval" and _ASKED.search(one.what):
            continue  # the papers are written
        if need in one.needs:
            points = max(points, (7.0 if main else 4.0) - 0.4 * one.needs.index(need))
        elif need in usual and one.kind in selling.kinds:
            points = max(points, 3.0 if main else 1.5)
    if not points:
        return 0
    if selling.industries:
        near = trades.near(one.industry, selling.industries)
        if not near and len(selling.industries) < 4:
            return 0  # whoever works for one trade alone is not helped with another
        points += (-3, 1, 3)[near]
    if one.kind in selling.kinds:
        points += 2 - 0.3 * selling.kinds.index(one.kind)
    points += 1 if one.size in selling.sizes else -2
    if comes_by and selling.homes[0] in here:
        points += 2
    if not lands and selling.homes:
        points += 1 if here & set(selling.homes) else -1.5
    if selling.place:
        points += 4 if one.town and one.town.lower() in selling.place.lower() else -2
    return points + (0.5 if one.sure == "sure" else 0) - 0.02 * (today() - one.date).days


#: What is bought before a place opens. Where it is open already, whoever sells this is too late.
_BEFORE = ("office fit-out", "office move", "construction", "machines")
_STANDS = re.compile(
    r"\b(?:opened|opens|inaugurat\w+|launched|unveiled|completed|moved|relocated|started operat\w+)\b", re.I
)
_TO_COME = re.compile(r"\b(?:will|to (?:open|build|move|equip|install)|plans?|leas\w+|signed|broke ground|under construction|next year|2027|second phase)\b", re.I)  # fmt: skip


#: Whoever writes the papers for an approval comes before it is asked for.
_ADVICE = ("drug approval", "tests and approvals", "compliance")
_ASKED = re.compile(r"\b(?:approv\w+|clear(?:ed|ance)|grant\w*|obtain\w*|certifi\w+|licen[cs]\w+|submi\w+|filed|CE mark\w*)\b", re.I)  # fmt: skip


def _is_open(one: Event) -> bool:
    return bool(_STANDS.search(one.what)) and not _TO_COME.search(f"{one.what} {one.plans}")


def _is_post(post: str, posts: Sequence[str]) -> bool:
    its = trades.group(post)
    return bool(its) and any(trades.group(one) == its for one in posts)


def index(event: Event) -> dict[str, Any]:
    """What a database looks events up by."""
    lands = sorted({one for one in (event.land, event.where) if one})
    return {"lands": lands, "needs": sorted({*event.needs, *event.usual})}


_TABLE = """
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, state TEXT NOT NULL, body TEXT NOT NULL, website TEXT, day TEXT, no TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_state ON events (state, day);
CREATE TABLE IF NOT EXISTS notes (name TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class Pool:
    """found: a headline says so. in: checked, and good. out: checked, and not good; kept so that nobody checks it again."""

    def __init__(self, path: str) -> None:
        self._db, self._lock = sqlite3.connect(path, check_same_thread=False), threading.Lock()
        self._db.executescript(_TABLE)

    def _do(self, words: str, *given: Any) -> list[tuple[Any, ...]]:
        with self._lock, self._db:
            return self._db.execute(words, given).fetchall()

    def add(self, stories: Iterable[Story]) -> int:
        """How many of them were new."""
        now, before = int(time.time()), self._db.total_changes
        for one in stories:
            self._do(
                "INSERT INTO events (id, state, body, day, created_at, expires_at) VALUES (?, 'found', ?, ?, ?, ?) ON CONFLICT DO NOTHING",
                one.id, json.dumps(one.as_dict(), ensure_ascii=False), one.day, now, now + KEPT_DAYS * _DAY,
            )  # fmt: skip
        return self._db.total_changes - before

    def waiting(self, most: int) -> list[Story]:
        """The next ones to check: those of the registers, then the kinds that most sellers live from, then the newest."""
        rows = self._do(
            "SELECT body FROM events WHERE state = 'found' ORDER BY json_extract(body, '$.firm') = '', "
            "json_extract(body, '$.kind') IN ('launch', 'partnership', 'leadership'), day DESC, id LIMIT ?",
            most,
        )
        return [story for (body,) in rows if (story := Story.of(json.loads(body)))]

    def settle(self, id: str, event: Event | None, no: str) -> str:
        """Writes down what the check has said. Says why an event does not get in after all."""
        if event:
            around = [str(event.date + timedelta(days=by)) for by in (-9, 9)]
            if self._do(
                "SELECT 1 FROM events WHERE state = 'in' AND website = ? AND day BETWEEN ? AND ? AND id <> ?",
                event.website, *around, id,
            ):  # fmt: skip
                event, no = None, "told already"
        now = int(time.time())
        if event:
            event.id = id
            self._do(
                "UPDATE events SET state = 'in', body = ?, website = ?, day = ?, no = NULL, expires_at = ? WHERE id = ?",
                json.dumps(event.as_dict(), ensure_ascii=False), event.website, event.day, now + KEPT_DAYS * _DAY, id,
            )  # fmt: skip
        else:
            self._do("UPDATE events SET state = 'out', no = ? WHERE id = ?", no[:200], id)
        return no

    def forget(self) -> None:
        """Rows leave after 30 days."""
        self._do(
            "DELETE FROM events WHERE expires_at < ? OR (state = 'in' AND day < ?)",
            int(time.time()), str(today() - timedelta(days=KEPT_DAYS)),
        )  # fmt: skip

    def since(self, day: date) -> list[Event]:
        rows = self._do("SELECT body FROM events WHERE state = 'in' AND day >= ? ORDER BY id", str(day))
        return [event for (body,) in rows if (event := Event.of(json.loads(body)))]

    def note(self, name: str, instead: str = "") -> str:
        rows = self._do("SELECT value FROM notes WHERE name = ?", name)
        return str(rows[0][0]) if rows else instead

    def keep(self, name: str, value: str) -> None:
        self._do("INSERT INTO notes VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value", name, value)
