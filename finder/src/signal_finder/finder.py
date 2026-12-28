"""From a website to what happened at the company in the last days.

    finder = Finder.from_env()
    answer = finder.find("acme.com", days=7)
    for one in answer.signals:
        print(one.date, one.what, one.source)

The way, everything beside each other:

    1  its own website: news pages, feeds, and the site map where there are neither; its open jobs, on the board its own website links
    2  Hacker News, GDELT when it has breath, and one web search for these days; the best pages they point to are opened
    3  one question to the model over the numbered, dated passages, and the checks of question.py

Whatever has no day that a page itself gives, and whatever may be about another company, is left out."""

from __future__ import annotations

import contextlib
import json
import logging
import re
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass, replace
from datetime import date, timedelta
from typing import Any, TypeVar
from urllib.parse import urljoin, urlsplit

from whorunsit import pages
from whorunsit.find import NotAWebsite, _start
from whorunsit.lines import read
from whorunsit.web import Page, one_website, registrable

from people_finder import post, site
from people_finder.model import Model
from people_finder.post import WHOLE
from people_finder.question import bare
from people_finder.search import KeyRefused, Search

from . import jobs, own, question, web
from .days import flat, named, said, window
from .passages import LETTERS, OWN, WEB, Passage, is_feed, of_article, of_feed, of_list

__all__ = ["Answer", "Finder", "NotAWebsite", "Signal"]
T = TypeVar("T")
_log = logging.getLogger("signal_finder")

MOST_DAYS, MOST_SIGNALS = 30, 10
# How long we wait, in seconds from the start: for the front page before others are asked without it; for everything that is read after the front page has
# come; and when reading ends however slow the website is.
FRONT_SECONDS, READ_SECONDS, LAST_SECONDS = 4.0, 6.5, 14.0
MOST_PASSAGES = 22  # in one question
BEFORE_DAYS = 120  # so far back we ask whether it was told before
NOBODY_THERE = "no such site"  # what the reader says when an address leads nowhere
MOST_OPENED, MOST_OTHERS = 4, 8  # articles of its own, and pages of others: those are asked beside each other


@dataclass(frozen=True)
class Signal:
    """One thing that happened, and the page that says so."""

    kind: str
    what: str
    why: str
    date: str
    source: str
    title: str
    sure: str  # sure, likely


@dataclass(frozen=True)
class Answer:
    """What happened, the newest first, or why there is nothing. `if answer:` asks whether there is anything."""

    website: str
    company: str = ""
    days: int = 7
    found: bool = False
    signals: tuple[Signal, ...] = ()
    looked_at: tuple[str, ...] = ()
    why: str = ""  # why there is nothing
    searches: int = 0
    cost_usd: float = 0.0  # by the price lists of the search and of the model
    model_usd: float = 0.0  # so much of it for the model
    seconds: float = 0.0
    trouble: str = (
        ""  # there is nothing, and the model or the search was out of order: ask again, and do not keep this answer
    )

    def __bool__(self) -> bool:
        return self.found

    def as_dict(self) -> dict[str, Any]:
        return {**asdict(self), "signals": [asdict(one) for one in self.signals], "looked_at": list(self.looked_at)}


class Finder:
    """One model, and one search if you have a key for one. Can be used by many threads."""

    def __init__(self, model: Model, search: Search | None = None) -> None:
        self.model, self.search = model, search

    @classmethod
    def from_env(cls) -> Finder:
        if not (model := Model.from_env()):
            raise ValueError(
                "a model is needed: set GEMINI_API_KEY (free at aistudio.google.com), or see people_finder/model.py for others"
            )
        return cls(model, Search.from_env())

    def find(self, website: str, days: int = 7, search: Search | None = None, use_search: bool = True) -> Answer:
        """What happened at the company with this website in the last `days` days (1 to 30)? `search` is another one for this question only;
        `use_search=False` asks no search service. Raises `NotAWebsite` when `website` is none, and ValueError when `days` is out of bounds."""
        if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= MOST_DAYS:
            raise ValueError(f"days must be a whole number from 1 to {MOST_DAYS}")
        name = _start(website).host.removeprefix("www.")
        mine = search or (self.search and self.search.copy()) if use_search else None
        run = _Run(name, days, self.model.copy(), mine)
        try:
            return run.answer()
        except KeyRefused as error:
            error.model_usd = run.model.usd
            raise
        finally:
            run.pool.shutdown(wait=False, cancel_futures=True)


class _Run:
    """One question."""

    def __init__(self, website: str, days: int, model: Model, search: Search | None) -> None:
        self.website, self.days, self.model, self.search = website, days, model, search
        self.since, self.until = window(days)
        self.began, self.reader, self.pool = time.monotonic(), site.Memory(), ThreadPoolExecutor(24)
        self.its = own.Its(website, Page(f"https://{website}/"), read(""), own.called(read(""), website))
        self.known = question.Known(self.its.name)
        self.ends = LAST_SECONDS
        self.looked: dict[str, None] = {}
        self.newest: date | None = None  # its own newest news, also when it is older than these days
        self.found: list[web.Found] = []  # what the search has shown for these days
        self.refused: list[question.Event] = []
        self.model.until = self.began + WHOLE
        if self.search:
            self.search.until = self.began + WHOLE

    # The answer.

    def answer(self) -> Answer:
        fronting = self._start(self._front)
        self._until(fronting, FRONT_SECONDS, None)
        if self.its.page.reason == NOBODY_THERE:
            return self._say([])
        news, hiring = self._start(self._own_news, fronting), self._start(self._jobs, fronting)
        others = [self._start(self._hacker_news), self._start(self._gdelt)]
        if self.search:
            others.append(self._start(self._web_search))
        self._until(fronting, LAST_SECONDS - 3, None)
        mine = self._until(news, self.ends, [])
        theirs = [one for some in others for one in self._until(some, self.ends, [])]
        board = self._until(hiring, self.ends, None)
        events = self._events(self._chosen(mine, theirs))
        events.sort(key=lambda one: (one.weight == "high", one.sure, one.day), reverse=True)
        signals = [self._signal(one) for one in events[: MOST_SIGNALS - bool(board)]]
        if board:
            title = f"{board.title} at {self.known.name}" if board.title == "Open jobs" else board.title
            signals.append(replace(board, what=f"{self.known.name} {board.what}", title=title))
        signals.sort(key=lambda one: one.date, reverse=True)
        return self._say(signals)

    def _front(self) -> None:
        """Its front page. Until that is here, the address has to do as its name. A slow website gets more time, but not without an end."""
        with one_website():
            self.its = own.front(self.website, self.reader)
        self.ends = min(LAST_SECONDS, max(1.5, time.monotonic() - self.began) + READ_SECONDS)

    @property
    def soon(self) -> float:
        """When the parts of a source have to be there, so that the source itself is not too late with all it has."""
        return self.ends - 0.4

    def _events(self, passages: list[Passage]) -> list[question.Event]:
        if not passages:
            return []
        about = self.its.about[:700] if self.its.page.text else "(cannot be read)"
        place = ", ".join(
            dict.fromkeys(one for one in (*self.its.towns[:3], self.known.town, self.known.country) if one)
        )
        head = f"Company: {self.known.name or self.its.name}, website {self.website}\nIt does: {self.known.trade}\nIt is in: {place or '(not known)'}\nIts front page says: {about}"
        if self.known.group:
            head += f"\nThis is only the unit of the group {self.known.group} in {self.known.land or place}. News of the group itself, or of its units elsewhere, is news of another company."
        letters = LETTERS if len(passages) < 14 else 450
        asked = question.Asked(head, passages, self.names, self.since, self.until)
        good: list[question.Event] = []
        for one in question.ask(self.model, asked, letters) or []:
            twin = next((other for other in good if question.alike(one, other)), None)
            if one.no:
                self.refused.append(one)
            elif twin:
                twin.told += [it for it in one.told if it not in twin.told]
            else:
                good.append(one)
        self._told_before([one for one in good if all(it.where == WEB for it in one.told)])
        self.refused += [one for one in good if one.no]
        return [one for one in good if not one.no]

    def _told_before(self, events: list[question.Event]) -> None:
        """Others like to tell old news again. What nobody but others tells is looked for in the time before these days, with a second search. Where that is
        out of order nobody has looked, and such an event is left out."""
        if not events or not self.search:
            return
        for event in events:
            told = {registrable(it.url) for it in event.told}
            others = {
                registrable(one.url)
                for one in self.found
                if (not one.day or self.since <= one.day)
                and question.also_tells(event, one.title, one.text, self.names)
            }
            event.seen = len({one for one in others - told if not web.is_silent(one)})
            if not event.sure and event.kind not in question.TOLD_BY_OTHERS:
                event.no = "only one website of others tells it, and the company does not"
        events = [one for one in events if not one.no]
        if not events:
            return
        some = sorted(events, key=lambda one: one.weight != "high")
        words = " ".join(web.words_of(one.what, self.names, 8 if len(some) == 1 else 4) for one in some[:4])
        name = self.known.full or self.known.name
        before, self.search.trouble = self.search.trouble, ""
        found = web.fresh(
            self.search, f"{name} {words}", self.since - timedelta(days=BEFORE_DAYS), self.since - timedelta(days=1), 12
        )
        if self.search.trouble:
            for one in events:
                one.no = "nobody could look whether it is old"
        self.search.trouble = before or self.search.trouble
        earlier = [one for one in found if self._is_earlier(one)]
        question.told_before(self.model, events, earlier, self.names)

    def _signal(self, event: question.Event) -> Signal:
        best = event.best
        return Signal(
            event.kind,
            event.what,
            event.why,
            event.day.isoformat(),
            best.url,
            best.title[:160],
            "sure" if event.sure else "likely",
        )

    def _say(self, signals: list[Signal]) -> Answer:
        trouble = "" if signals else self.model.trouble or (self.search.trouble if self.search else "")
        why = ""
        if not signals:
            why = "its website cannot be read, and " if not self.its.page.text else ""
            if self.newest and self.newest < self.since:
                why += f"its own newest entry is of {said(self.newest)}, and "
            why += f"nothing that could be proved happened there in the last {self.days} days"
            if self.its.page.reason == NOBODY_THERE:
                why = "there is no website at this address"
        return Answer(
            website=self.website,
            company=self.known.name or self.its.name,
            days=self.days,
            found=bool(signals),
            signals=tuple(signals),
            looked_at=tuple(self.looked),
            why=why,
            searches=self.search.count if self.search else 0,
            cost_usd=round(self.model.usd + (self.search.usd if self.search else 0), 6),
            model_usd=round(self.model.usd, 6),
            seconds=round(time.monotonic() - self.began, 2),
            trouble=trouble,
        )

    def _is_earlier(self, one: web.Found) -> bool:
        """From before these days, and about this company. A page that was written on later, and names a day of these, proves nothing."""
        if (one.day and one.day >= self.since) or any(day >= self.since for day in named(f"{one.title} {one.text}")):
            return False
        return any(web.has(flat(f"{one.title} {one.text}"), name) for name in self.names)

    # Its own website.

    def _get(self, url: str) -> Page:
        with one_website():
            return self.reader.get(url)

    def _own_news(self, fronting: Future[None]) -> list[Passage]:
        fronting.result()
        its, page = self.its, self.its.page
        if not page.text:
            return []
        self.looked["its website"] = None
        found = of_list(page.text, page.url, its.homes)
        feeds, places = own.feeds(page, its.homes), own.news_pages(page, its.sheet, its.homes)
        reading = [(url, self._start(self._get, url)) for url in [*feeds, *places]]
        feeds_read, more = 0, list[str]()
        for url, future in reading:
            text = self._until(future, self.soon - 1.5, Page(url)).text
            if text and is_feed(text):
                some = of_feed(text, url)
                feeds_read += bool(some)
            else:
                there = future.result().url if text else url
                some = of_list(text, there, its.homes) if text else []
                more += own.feeds(Page(there, 200, text), its.homes) if text else []
            if some:
                self.looked["its news page"] = None
            found += some
        if not feeds_read:
            for url in list(dict.fromkeys([*more, *([own.usual_feed(page)] if not found else [])]))[:2]:
                if (
                    url
                    and (text := self._until(self._start(self._get, url), self.soon - 1.5, Page(url)).text)
                    and is_feed(text)
                ):
                    self.looked["its news page"] = None
                    found += of_feed(text, url)
        found = [one for one in found if bare(one.url) != bare(page.url) or one.firm]
        if not [one for one in found if one.firm or one.url != one.page]:
            found += self._by_site_map()
        self.newest = max((one.day for one in found if one.day <= self.until), default=None)
        return self._read_on(self._new(found))

    def _new(self, some: list[Passage]) -> list[Passage]:
        """Of these days, each once, the firm ones first."""
        kept: dict[str, Passage] = {}
        for one in sorted(some, key=lambda one: (not one.firm, -len(one.text))):
            if self.since <= one.day <= self.until:
                kept.setdefault(bare(one.url) if one.url != one.page else f"{one.url} {one.title}", one)
        return sorted(kept.values(), key=lambda one: one.day, reverse=True)

    def _by_site_map(self) -> list[Passage]:
        """The pages of news that were changed in these days, opened: each has to say itself when it came out."""
        front = self.its.page.url
        named = re.findall(r"(?im)^\s{0,9}sitemap:\s{0,9}(https?://\S+)", self._get(urljoin(front, "/robots.txt")).text)
        maps = [one for one in named if registrable(one) in self.its.homes][:2] or [urljoin(front, "/sitemap.xml")]
        listed: list[tuple[str, date | None]] = []
        for future in [self._start(self._get, one) for one in maps]:
            listed += own.of_map(self._until(future, self.soon - 2.5, Page("")).text)
        below = [
            link
            for link, day in listed
            if link.split("?")[0].endswith((".xml", ".gz")) and (not day or day >= self.since)
        ]
        below.sort(key=lambda link: own.TELLS.search(link) is None)
        for future in [self._start(self._get, one) for one in below[:2] if one.endswith(".xml")]:
            listed += own.of_map(self._until(future, self.soon - 2.5, Page("")).text)
        self.looked["its site map"] = None
        opening = [self._start(self._article, link, OWN) for link in own.changed(listed, self.since, self.its.homes)]
        return [one for future in opening if (one := self._until(future, self.soon - 0.5, None))]

    def _article(self, url: str, where: str) -> Passage | None:
        page = self._get(url)
        if not page.text or pages.asks_for_a_human(page.text):
            return None
        return of_article(page.text, page.url, where, () if where == OWN else self.names)

    def _read_on(self, new: list[Passage]) -> list[Passage]:
        """Opens the articles of which we know too little, or whose day is not certain. The article decides."""
        short = [one for one in new if one.url != one.page and (not one.firm or len(one.text) < 200)][:MOST_OPENED]
        opening = {one.url: self._start(self._article, one.url, OWN) for one in short}
        read_on = []
        for one in new:
            whole = self._until(opening[one.url], self.soon, None) if one.url in opening else None
            if whole and self.since <= whole.day <= self.until:
                read_on.append(
                    replace(
                        whole,
                        title=one.title if len(one.title) > 12 else whole.title,
                        day=min(whole.day, one.day) if one.firm else whole.day,
                    )
                )
            elif one.firm and not whole:
                read_on.append(one)
        return read_on

    # Its open jobs.

    def _jobs(self, fronting: Future[None]) -> Signal | None:
        fronting.result()
        its, page = self.its, self.its.page
        if not page.text:
            return None
        board = jobs.its_board(jobs.boards(page.text, page.url), its.names, alone=False)
        places, been = own.job_pages(page, its.sheet, its.homes), {page.url}
        for _ in range(3):
            if board or not places:
                break
            url = places.pop(0)
            been.add(url)
            there = self._get(url)
            if there.text:
                board = jobs.its_board(jobs.boards(there.text, there.url), its.names, alone=True)
                places = [one for one in own.job_pages(there, read(there.text), its.homes) if one not in been] + places
        if not board:
            return None
        data = self._get(board.data)
        if data.reason == "too big" and board.service == "ashby":  # made for programs, and in one piece however long
            with contextlib.suppress(post.Trouble):
                data = replace(
                    data, text=json.dumps(post.ask("the job board", board.data, {}, None, seconds=6, turns=1))
                )
        some = jobs.open_jobs(board, data.text)
        if some:
            self.looked["its open jobs"] = None
        said_of = jobs.hiring(some, self.since, self.until)
        if not said_of:
            return None
        what, why, day, newest = said_of
        source, title = (newest.url, newest.title) if len(some) == 1 else (board.page, "Open jobs")
        return Signal("hiring", f"{what}.", why, day.isoformat(), source, title, "sure")

    # What others say.

    def _hacker_news(self) -> list[Passage]:
        stories = web.hacker_news(self.website, self.since)
        self.looked["Hacker News"] = None
        found = [one for story in stories if (one := web.of_hacker_news(story))]
        links = [
            str(one["url"])
            for one in stories
            if not re.match(r"(?:Show|Launch) HN\b", str(one.get("title")))
            and len(bare(str(one["url"]))) > len(self.website) + 3
        ]
        opening = [self._start(self._article, link, OWN) for link in list(dict.fromkeys(links))[:2]]
        return found + [
            one
            for future in opening
            if (one := self._until(future, self.soon, None)) and self.since <= one.day <= self.until
        ]

    def _gdelt(self) -> list[Passage]:
        found = web.gdelt(self.its.name, self.days)
        if found:
            self.looked["GDELT"] = None
        return self._read_all(web.worth_opening(found, self.its, self.names, self.since, self.until, 2))

    def _web_search(self) -> list[Passage]:
        assert self.search
        self.known = question.known(
            self.model,
            self.website,
            self.its.name if self.its.page.text else "",
            self.its.about if self.its.page.text else "",
        )
        name = self.known.full or self.known.name
        found = web.fresh(
            self.search, f"{name} {self.website} {self.known.trade} announcement", self.since, self.until, 15
        )
        self.found = found
        if not self.search.trouble:
            self.looked["web search"] = None
        return self._read_all(web.worth_opening(found, self.its, self.names, self.since, self.until, MOST_OTHERS))

    @property
    def names(self) -> tuple[str, ...]:
        """How others may write it. The word in its address counts only where it is the whole name, and a group's name does not mean its unit in one country."""
        label = self.website.partition(".")[0]
        some = [self.known.name] if self.known.group else [self.known.name, self.known.full, *self.its.names[:2]]
        if any(question.joined(name) == question.joined(label) for name in some):
            some.append(label)
        whole = question.joined(self.known.name)
        return tuple(
            dict.fromkeys(
                name
                for name in some
                if len(name) > 1 and not (question.joined(name) != whole and whole.startswith(question.joined(name)))
            )
        )

    def _is_own(self, url: str) -> bool:
        """Its own page? Of a group's website only the part that belongs to this unit."""
        if registrable(url) not in self.its.homes:
            return False
        part = re.match(r"/([a-z]{2}(?:-[a-z]{2})?)(?:/|\.|$)", urlsplit(self.its.page.url).path)
        return not (self.known.group and part) or urlsplit(url).path.startswith(f"/{part[1]}")

    def _read_all(self, good: list[web.Found]) -> list[Passage]:
        """The pages behind the results, each with its own day and its own words about this company. One that cannot be opened counts for nothing."""
        opening = [self._start(self._other, one) for one in good]
        return [one for future in opening if (one := self._until(future, self.soon, None))]

    def _other(self, one: web.Found) -> Passage | None:
        where = OWN if self._is_own(one.url) else WEB
        page = self._get(one.url)
        if not page.text or pages.asks_for_a_human(page.text):
            return None
        told = of_article(page.text, page.url, where, () if where == OWN else self.names)
        if not told or not self.since <= told.day <= self.until:
            return None
        if where == OWN:
            return told
        theirs = web.is_theirs(self.its, self.known, self.names, told, page.text)
        return replace(told, page=f"about them: {theirs}") if theirs else None

    def _chosen(self, mine: list[Passage], theirs: list[Passage]) -> list[Passage]:
        """What goes into the question: each page once, its own first."""
        kept: dict[str, Passage] = {}
        for one in [*mine[: MOST_PASSAGES - 6], *theirs]:
            kept.setdefault(bare(one.url) if one.url != one.page else f"{one.url} {one.title}", one)
        return list(kept.values())[:MOST_PASSAGES]

    # Waiting.

    def _start(self, what: Callable[..., T], *given_to: Any) -> Future[T]:
        return self.pool.submit(what, *given_to)

    def _until(self, future: Future[T], second: float, instead: T) -> T:
        """What came until that second of the question. A page that breaks the reader costs a passage, never the answer."""
        try:
            return future.result(timeout=max(0.05, self.began + second - time.monotonic()))
        except TimeoutError:
            return instead
        except KeyRefused:
            raise
        except Exception as error:
            _log.error("a page broke the reader: %s", type(error).__name__)
            return instead
