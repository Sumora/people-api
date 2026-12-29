"""Fills the pool of events, one small piece of work at a time, for all sellers at once.

    collector.work({"do": "register", "name": "trials"})    what an official register has new: no search needed
    collector.work({"do": "search", "turn": 17})            one search of the plan, and what its headlines tell
    collector.work({"do": "check", "stories": [...]})       some of what was found: true? new? whose website? what does it bring?

It keeps nothing. Whoever calls it keeps the stories, gives them back to be checked, counts the searches and stops when the day's are used up: the hosted API
does so in api/src/events.ts, `python -m buyer_finder --collect` with a file on your own machine."""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlsplit

from people_finder import post
from people_finder.model import Model
from people_finder.question import fold
from people_finder.search import Search
from signal_finder import web
from signal_finder.days import given, named, window
from signal_finder.passages import LATER_PAGE, is_lesson, is_recap
from signal_finder.web import Found

from . import facts, plan, pool, registers
from .events import Event, Story
from .names import key, plain_marks
from .proof import Desk, day_in, is_no_proof

_log = logging.getLogger("buyer_finder")

MOST_READ, AT_ONCE = 30, 10  # headlines of one search that are read, and so many in one question
MOST_CHECKED = 8  # stories in one piece of work
SECONDS = 80.0  # one piece of work
WANTED = (
    "News of these days about one company, told by itself or by a newspaper, with its name, the amount and the place. "
    "Not wanted: market reports, lists of many companies, guides, share prices, job adverts, older events."
)


class Collector:
    """One model and one search, or none: then the registers go on filling the pool."""

    def __init__(self, model: Model, search: Search | None = None) -> None:
        self.model, self.search = model, search

    def work(self, asked: dict[str, Any]) -> dict[str, Any]:
        """One piece of work and its bill. ValueError when it is none."""
        began, model, search = time.monotonic(), self.model.copy(), self.search and self.search.copy()
        model.until = began + SECONDS
        if search:
            search.until = began + SECONDS
        what = asked.get("do")
        if asked.get("pool") is False:
            search = None
        if what == "register":
            found = self._register(str(asked.get("name")), model)
        elif what == "search":
            found = self._search(asked, model, search)
        elif what == "check":
            found = self._check(asked, model, search)
        else:
            raise ValueError("do has to be register, search or check")
        return {
            "trouble": model.trouble or (search.trouble if search else ""),
            **found,
            "registers": registers.names(),
            "searches": search.count if search else 0,
            "cost_usd": round(model.usd + (search.usd if search else 0), 6),
            "model_usd": round(model.usd, 6),
            "seconds": round(time.monotonic() - began, 1),
        }

    def _register(self, name: str, model: Model) -> dict[str, Any]:
        if name not in registers.names():
            raise ValueError("there is no such register here")
        since, until = window(pool.KEPT_DAYS - 1 if name in ("devices", "medicines") else 14)
        try:
            return {"stories": [one.as_dict() for one in registers.ask(name, since, until) if key(one.company)]}
        except post.Trouble as trouble:
            return {"stories": [], "trouble": str(trouble)}
        except Exception as error:  # a register that has changed its shape costs its events and nothing else
            _log.error("register %s: %s", name, type(error).__name__)
            return {"stories": [], "trouble": f"{name} has said something else than before"}

    def _search(self, asked: dict[str, Any], model: Model, search: Search | None) -> dict[str, Any]:
        """One search of the plan, in the last days; every third round goes back two weeks, for what was missed."""
        turn = asked.get("turn")
        if isinstance(turn, bool) or not isinstance(turn, int) or turn < 0:
            raise ValueError("turn has to be a number")
        if not search:
            return {"stories": []}
        since, until = window(14 if turn // plan.rounds() % 3 == 0 else 5)
        since, until = given(asked.get("since")) or since, given(asked.get("until")) or until
        words = plan.words(turn)
        return {"stories": [one.as_dict() for one in look_for(words, model, search, since, until)], "words": words}

    def _check(self, asked: dict[str, Any], model: Model, search: Search | None) -> dict[str, Any]:
        stories = [story for one in facts.some(asked.get("stories")) if (story := Story.of(one))][:MOST_CHECKED]
        desk, ends = Desk(model, search), time.monotonic() + SECONDS - 5
        try:
            working = [(one, desk.start(desk.examine, one)) for one in stories]
            checked = []
            for story, future in working:
                event, no = desk.wait(future, ends - time.monotonic(), (None, ""))
                # Without a word against it nobody has looked at it: it is asked for again.
                if event or (no and not no.startswith("nobody could")):
                    checked.append(self._said(story, event, no))
            return {"checked": checked}
        finally:
            desk.close()

    @staticmethod
    def _said(story: Story, event: Event | None, no: str) -> dict[str, Any]:
        if not event:
            return {"id": story.id, "no": no}
        return {"id": story.id, "event": {**event.as_dict(), "id": story.id}, **pool.index(event)}


def look_for(words: str, model: Model, search: Search, since: date, until: date, most: int = MOST_READ) -> list[Story]:
    """One search, and what its headlines tell of single companies."""
    good = worth_reading(web.fresh(search, words, since, until, 50, WANTED), since, until)[:most]
    parts = [good[at : at + AT_ONCE] for at in range(0, len(good), AT_ONCE)]
    if not parts:
        return []
    with ThreadPoolExecutor(len(parts)) as beside:
        found = [one for some in beside.map(lambda part: facts.read(model, part, until), parts) for one in some]
    return list({one.id: one for one in reversed(found)}.values())[::-1]


def worth_reading(some: Iterable[Found], since: date, until: date) -> list[Found]:
    """Without what cannot be a proof, what is older by its own address or words, and what tells the same headline again."""
    kept: list[tuple[set[str], Found]] = []
    for one in some:
        path, title = urlsplit(one.url).path, plain_marks(one.title)
        if is_no_proof(one.url) or len(path) < 4 or one.url.lower().endswith(".pdf"):
            continue
        if not one.day or not since <= one.day <= until:
            continue
        if LATER_PAGE.search(one.url) or is_recap(title) or is_lesson(title) or web._HARDLY.search(title):
            continue
        if (its := day_in(one.url)) and its < since - timedelta(days=2):
            continue
        if (days := named(f"{title} {one.text[:700]}")) and max(days) < since - timedelta(days=1):
            continue
        words = {word for word in fold(title).split() if len(word) > 3 or word.isdigit()}
        if not any(len(words & other) >= max(3, 0.6 * min(len(words), len(other))) for other, _ in kept):
            kept.append((words, one))
    return [one for _, one in kept]


# On your own machine.


def fill(collector: Collector, kept: pool.Pool, searches: int, say: Callable[[str], None] = lambda _: None) -> None:
    """Asks every register once, and then searches and checks until so many searches are used up, or until nothing is left to check."""
    kept.forget()
    for name in registers.names():
        said = collector.work({"do": "register", "name": name})
        say(f"{name}: {kept.add(filter(None, map(Story.of, said['stories'])))} new {said['trouble']}")
    used, idle = 0, 0
    while used < searches or (not searches and idle < 1):
        waiting = kept.waiting(MOST_CHECKED)
        if waiting and (len(waiting) == MOST_CHECKED or idle):
            said, idle = collector.work({"do": "check", "stories": [one.as_dict() for one in waiting]}), 0
            settle(kept, waiting, said)
            say(f"checked {len(waiting)}: {sum('event' in one for one in said['checked'])} in")
        elif collector.search and searches:
            turn = int(kept.note("turn", "0"))
            said = collector.work({"do": "search", "turn": turn})
            kept.keep("turn", str(turn + 1))
            new = kept.add(filter(None, map(Story.of, said["stories"])))
            idle += not new
            say(f"{said.get('words')}: {new} new")
        else:
            idle += 1
            continue
        used += int(said["searches"])


def settle(kept: pool.Pool, stories: list[Story], said: dict[str, Any]) -> None:
    """What the check has said goes into the pool. What it had no time for waits, but not for ever."""
    done = {one["id"]: one for one in said["checked"]}
    for story in stories:
        its = done.get(story.id)
        if its:
            kept.settle(story.id, Event.of(its.get("event")), str(its.get("no") or "half an answer"))
        elif kept.note(f"again:{story.id}"):
            kept.settle(story.id, None, "nobody had time to look at it")
        else:
            kept.keep(f"again:{story.id}", re.sub(r"\W", "", str(time.time())))
