"""From the seller's own website to the companies that have a fresh reason to buy from it.

    finder = Finder.from_env()
    answer = finder.find("your-company.com", days=14)
    for one in answer.companies:
        print(one.company, one.date, one.why, one.source)

The way:

    1  its own website: what it sells, to whom, where, and which events make somebody need exactly that (question.understand). This is kept for a month
    2  the pool: events of the last days, collected and checked once for everybody (collector.py, proof.py). Code picks those that could fit (pool.fitting)
    3  the model chooses among them, and then judges each: a possible customer? does the need follow from the event? (question.choose, question.judge)
    4  only for a narrow trade of which the pool knows too little: a few searches of its own, checked in the same strict way

A wrong company costs more than a missing one: whatever is in doubt is left out, and nobody is a good answer. What was judged once for a seller is kept too, so
the same question gives the same companies."""

from __future__ import annotations

import os
import re
import time
from collections.abc import Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
from datetime import timedelta
from typing import Any
from urllib.parse import urlsplit

from whorunsit.find import NotAWebsite, _start
from whorunsit.lines import read
from whorunsit.web import Page, one_website, registrable

from people_finder.model import Model
from people_finder.parked import PARKED
from people_finder.post import WHOLE
from people_finder.search import KeyRefused, Search
from signal_finder import own
from signal_finder.days import today, window

from . import collector, pool, question, seller
from .events import Event, Story
from .names import key, plain_marks, same_company
from .proof import NOBODY_THERE, Desk
from .question import Selling, Verdict

#: The reason is a conclusion, so nobody is told that somebody needs it.
_IT_NEEDS = re.compile(r"^It (?:now )?needs\b")

__all__ = ["Answer", "Company", "Finder", "NotAWebsite", "Seller"]

USUAL_DAYS, MOST_DAYS, MOST_COMPANIES = 14, 30, 10
FRONT_SECONDS, INNER_SECONDS = 8.0, 2.5  # for the front page of the seller, then for its other pages
JUDGED_AT_ONCE, MOST_JUDGED = 5, 15
FEW = 3  # with fewer than that a narrow trade gets searches of its own
OWN_SEARCHES, OWN_CHECKS, OWN_SECONDS = 2, 3, 14.0


@dataclass(frozen=True)
class Seller:
    """What we understood of whoever asks."""

    website: str
    what: str = ""
    buyers: str = ""


@dataclass(frozen=True)
class Company:
    """Somebody with a reason to buy, and the page that proves it."""

    company: str
    website: str
    what: str
    kind: str
    date: str
    source: str
    title: str
    why: str
    sure: str  # sure, likely


@dataclass(frozen=True)
class Answer:
    """Who has a reason to buy, the best first, or why nobody is named. `if answer:` asks whether there is anybody."""

    website: str
    seller: Seller
    days: int = USUAL_DAYS
    found: bool = False
    companies: tuple[Company, ...] = ()
    looked_at: tuple[str, ...] = ()
    why: str = ""  # why there is nobody
    searches: int = 0
    cost_usd: float = 0.0  # by the price lists of the search and of the model
    model_usd: float = 0.0  # so much of it for the model
    seconds: float = 0.0
    #: There is nobody, and the model or the search was out of order: ask again, and do not keep this answer.
    trouble: str = ""
    kept: dict[str, Any] | None = None  # what we know of the seller now: give it back with the next question
    stories: tuple[dict[str, str], ...] = field(default=())  # found on the way, not checked yet: good for the pool

    def __bool__(self) -> bool:
        return self.found

    def as_dict(self) -> dict[str, Any]:
        its = {name: value for name, value in asdict(self).items() if name not in ("kept", "stories")}
        return {**its, "companies": [asdict(one) for one in self.companies], "looked_at": list(self.looked_at)}

    def as_kept(self) -> dict[str, Any]:
        """The same with what whoever keeps the pool wants to know."""
        return {**self.as_dict(), "kept": self.kept, "stories": list(self.stories)}


class Finder:
    """One model, one search and one pool of events. Can be used by many threads."""

    def __init__(self, model: Model, search: Search | None = None, events: pool.Pool | None = None) -> None:
        self.model, self.search, self.events = model, search, events

    @classmethod
    def from_env(cls) -> Finder:
        """EVENTS_FILE names the pool on your own machine: fill it with `python -m buyer_finder --collect`."""
        if not (model := Model.from_env()):
            raise ValueError(
                "a model is needed: set GEMINI_API_KEY (free at aistudio.google.com), or see people_finder/model.py for others"
            )
        path = os.environ.get("EVENTS_FILE", "")
        return cls(model, Search.from_env(), pool.Pool(path) if path else None)

    def find(
        self,
        website: str,
        days: int = USUAL_DAYS,
        search: Search | None = None,
        use_search: bool = True,
        kept: dict[str, Any] | None = None,
        events: Sequence[Any] | None = None,
    ) -> Answer:
        """Who has had a reason to buy from the company with this website in the last `days` days (1 to 30)? `search` is another one for this question only.
        `kept` is what an earlier answer said of this seller, `events` the rows of a pool that somebody else keeps. Raises `NotAWebsite` when `website` is
        none, and ValueError when `days` is out of bounds."""
        if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= MOST_DAYS:
            raise ValueError(f"days must be a whole number from 1 to {MOST_DAYS}")
        run = self._run(website, days, search, use_search)
        since = window(days)[0]
        if events is not None:
            its = [one for one in map(Event.of, events) if one]
        else:
            its = self.events.since(since) if self.events else []
        mine = kept if kept is not None or not self.events else _read(self.events.note(f"seller:{run.website}"))
        try:
            answer = run.answer(its, mine)
        except KeyRefused as error:
            error.model_usd = run.model.usd
            raise
        finally:
            run.desk.close()
        if self.events and kept is None and answer.kept:
            self.events.keep(f"seller:{run.website}", _written(answer.kept))
        return answer

    def know(self, website: str, search: Search | None = None, use_search: bool = True) -> Answer:
        """Only the first step: whoever keeps the pool wants to know the seller before it hands over the events that could fit."""
        run = self._run(website, USUAL_DAYS, search, use_search)
        try:
            why = run.know(None)
            return run.say([], why)
        finally:
            run.desk.close()

    def _run(self, website: str, days: int, search: Search | None, use_search: bool) -> _Run:
        name = _start(website).host.removeprefix("www.")
        mine = search or (self.search and self.search.copy()) if use_search else None
        return _Run(name, days, self.model.copy(), mine)


class Know:
    """The first step as a question of its own, for the server."""

    def __init__(self, finder: Finder) -> None:
        self.search, self.find = finder.search, finder.know


class _Run:
    """One question."""

    def __init__(self, website: str, days: int, model: Model, search: Search | None) -> None:
        self.website, self.days, self.model, self.search = website, days, model, search
        self.began, self.desk = time.monotonic(), Desk(model, search, frugal=True)
        self.its = own.Its(website, Page(f"https://{website}/"), read(""), own.called(read(""), website))
        self.selling: Selling | None = None
        self.read_on = ""
        self.judged: dict[str, Verdict] = {}
        self.looked: dict[str, None] = {}
        self.stories: list[Story] = []
        self.model.until = self.began + WHOLE
        if self.search:
            self.search.until = self.began + WHOLE

    def answer(self, events: list[Event], kept: dict[str, Any] | None) -> Answer:
        if why := self.know(kept):
            return self.say([], why)
        assert self.selling
        since = window(self.days)[0]
        self.looked[f"{len(events)} checked events of the last {self.days} days"] = None
        fit = [one for one in pool.fitting(self.selling, events, since) if not self._is_seller(one)]
        good = self._chosen(fit)
        if len(good) < FEW and self.selling.narrow and self.search:
            known = {one.website for one in good}
            good += [one for one in self._chosen(self._own_search()) if one.website not in known]
        good.sort(key=lambda one: (-self.judged[one.id].strength, one.sure != "sure", -one.date.toordinal(), one.id))
        return self.say(good[:MOST_COMPANIES])

    # The seller.

    def know(self, kept: dict[str, Any] | None) -> str:
        """What it sells, from an earlier question or from its website. Says why it cannot be known."""
        if isinstance(kept, dict) and (selling := Selling.of(kept.get("selling"))):
            self.selling, self.read_on = selling, str(kept.get("read_on") or today())
            judged = kept.get("judged")
            for id, its in (judged if isinstance(judged, dict) else {}).items():
                if isinstance(its, list) and len(its) == 2 and isinstance(its[0], int):
                    self.judged[id] = Verdict(its[0], str(its[1]))
        else:
            text = self._own_words()
            if self.its.page.reason == NOBODY_THERE:
                return "there is no website at this address"
            if self.its.page.reason == PARKED:
                return PARKED
            if not text:
                return "your website cannot be read, so nobody knows what you sell"
            self.selling = question.understand(self.model, self.website, text) or question.understand(
                self.model, self.website, text
            )
            self.read_on = today().isoformat()
        if not self.selling:
            return "what you sell could not be read from your website"
        self.looked["your website"] = None
        if self.selling.sells_to == "people":
            return "by its website it sells to private people, and this question is for those who sell to companies"
        if self.selling.sells_to != "companies" or not self.selling.needs:
            return "your website does not say clearly what you sell to companies"
        return ""

    def _own_words(self) -> str:
        """The words of its own website. Where it cannot be opened, what the search shows of it."""
        desk = self.desk
        self.its = desk.wait(desk.start(desk.front_of, self.website), FRONT_SECONDS, self.its)
        if self.its.page.reason in (NOBODY_THERE, PARKED):
            return ""
        text = ""
        if " ".join(self.its.sheet.lines):
            ends = time.monotonic() + INNER_SECONDS
            asked = [desk.start(self._page, url) for url in seller.inner_pages(self.its)]
            text = seller.text_of(self.its, [desk.wait(one, ends - time.monotonic(), Page("")) for one in asked])
        if len(text) < 500 and self.search:
            said_there = self.search.find(
                f"{self.website} what the company sells, its services and customers", self.website, 8
            )
            text += "\n\n" + "\n".join(
                f"From {urlsplit(one.url).path or '/'}: {plain_marks(one.title)}. {plain_marks(one.text)[:900]}"
                for one in said_there
                if registrable(one.url) == registrable(self.website)
            )
        return text if len(text.strip()) > 200 else ""

    def _page(self, url: str) -> Page:
        with one_website():
            return self.desk.reader.get(url)

    def _is_seller(self, one: Event) -> bool:
        assert self.selling
        mine = registrable(self.website)
        return (
            one.website == mine
            or same_company(one.company, self.selling.name)
            or key(one.company) == key(mine.partition(".")[0])
        )

    # The events.

    def _chosen(self, events: list[Event]) -> list[Event]:
        """Those that the model would call about. What was judged in an earlier question is not judged again."""
        assert self.selling
        new = [one for one in events if one.id not in self.judged]
        # A few are all looked at closely. Only of many the best are chosen first.
        good: list[Event] | None = new
        if len(new) > MOST_JUDGED:
            good = question.choose(self.model, self.selling, new) or question.choose(self.model, self.selling, new)
        if good is None:
            return []
        # Judged in small parts beside each other: that is faster, and the model looks closer.
        parts = [good[at : at + JUDGED_AT_ONCE] for at in range(0, len(good), JUDGED_AT_ONCE)]
        with ThreadPoolExecutor(max(1, len(parts))) as beside:
            for some in beside.map(lambda part: question.judge(self.model, self.selling, part), parts):  # type: ignore[arg-type]
                self.judged |= some
        looked = {one.id for one in good}
        for one in new:
            if one.id not in looked:
                self.judged[one.id] = Verdict(0, "not chosen")
        return [one for one in events if (its := self.judged.get(one.id)) and its.strength]

    def _own_search(self) -> list[Event]:
        """For a narrow trade: its own events are searched for, and the best are checked as strictly as everything in the pool."""
        assert self.selling and self.search
        self.looked["web search"] = None
        since, until = window(self.days)
        ends = time.monotonic() + OWN_SECONDS
        looking: list[Future[list[Story]]] = [
            self.desk.start(collector.look_for, one.query, self.model, self.search, since, until, 20)
            for one in self.selling.occasions[:OWN_SEARCHES]
        ]
        for one in looking:
            for story in self.desk.wait(one, ends - time.monotonic(), []):
                if not any(same_company(story.company, other.company) for other in self.stories):
                    self.stories.append(story)
        wanted = [it for it in self.stories if not self.selling.lands or it.land in ("", *self.selling.lands)]
        wanted = [it for it in wanted if it.id not in self.judged and it.kind in (*self.selling.kinds, "other")]
        examining = [self.desk.start(self.desk.examine, one) for one in wanted[:OWN_CHECKS]]
        events = [self.desk.wait(one, ends - time.monotonic(), (None, ""))[0] for one in examining]
        return [one for one in events if one and one.date >= since and not self._is_seller(one)]

    # What is said.

    def say(self, events: list[Event], why: str = "") -> Answer:
        some = tuple(
            Company(
                one.company,
                one.website,
                one.what,
                one.kind,
                one.day,
                one.source,
                one.title,
                _IT_NEEDS.sub("It may need", self.judged[one.id].why),
                one.sure,
            )
            for one in events
        )
        if not some and not why:
            why = f"no company with a reason that could be proved was found in the last {self.days} days"
        about = self.selling
        return Answer(
            website=self.website,
            seller=Seller(self.website, about.what if about else "", about.buyers if about else ""),
            days=self.days,
            found=bool(some),
            companies=some,
            looked_at=tuple(self.looked),
            why=why if not some else "",
            searches=self.search.count if self.search else 0,
            cost_usd=round(self.model.usd + (self.search.usd if self.search else 0), 6),
            model_usd=round(self.model.usd, 6),
            seconds=round(time.monotonic() - self.began, 2),
            trouble="" if some else self.model.trouble or (self.search.trouble if self.search else ""),
            kept={
                "selling": about.as_dict(),
                "read_on": self.read_on,
                "judged": {id: [its.strength, its.why] for id, its in list(self.judged.items())[-400:]},
            }
            if about
            else None,
            stories=tuple(one.as_dict() for one in self.stories),
        )


def _written(kept: dict[str, Any]) -> str:
    import json

    return json.dumps(kept, ensure_ascii=False)


def _read(text: str) -> dict[str, Any] | None:
    """What was kept of a seller, for a month."""
    import json

    kept = json.loads(text) if text else None
    old = (today() - timedelta(days=pool.KEPT_DAYS)).isoformat()
    return kept if kept and str(kept.get("read_on")) > old else None
