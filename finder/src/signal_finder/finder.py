"""From a website to what happened at the company in the last days.

    finder = Finder.from_env()
    answer = finder.find("acme.com", days=7)
    for one in answer.signals:
        print(one.date, one.what, one.source)

The way:

    1  beside each other: its own website (news pages, feeds, and the site map where there are neither); its open jobs, on the board that its own website
       links; Hacker News; GDELT when it has breath; and one web search for these days and some time before them. It is
       left out where its own website has told enough, and made up for when that turns out to be no news
    2  one question to the model over the numbered, dated passages, those of the search in the words that the search shows, and the checks of question.py
    3  meanwhile the pages behind the search are opened. What an older page tells as well is no news: one of its own, or one that the search has shown. What
       only others tell, and whatever is in doubt, gets a second look with the page itself: is it this very company, did it happen, was it known before? One
       page of others that stands this look is "likely", two are "sure"

Whatever has no day that a page itself gives, and whatever may be about another company, is left out."""

from __future__ import annotations

import contextlib
import json
import logging
import re
import time
from collections import Counter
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
from people_finder.parked import PARKED
from people_finder.post import WHOLE
from people_finder.question import bare
from people_finder.search import KeyRefused, Search

from . import jobs, own, question, web
from .days import flat, named, said, window
from .passages import (
    LETTERS,
    OWN,
    TELLS,
    WEB,
    Passage,
    day_of_article,
    is_feed,
    is_lesson,
    is_paid_for,
    is_recap,
    of_article,
    of_feed,
    of_list,
    same_headline,
)

__all__ = ["Answer", "Finder", "NotAWebsite", "Signal"]
T = TypeVar("T")
_log = logging.getLogger("signal_finder")

MOST_DAYS, MOST_SIGNALS = 30, 10
# How long we wait, in seconds from the start: for the front page before others are asked without it; for everything that is read after the front page has
# come; and when reading ends however slow the website is.
FRONT_SECONDS, READ_SECONDS, LAST_SECONDS = 4.0, 7.0, 14.0
SLOWEST_FRONT = 9.0  # after that nobody waits for its own website any more
OPEN_SECONDS = 2.0  # and for the pages that a search points to, after the model has read what the search shows of them
NAME_SECONDS = 5.5  # so long the search waits for the front page: without it the address is all we know
NEWS_SECONDS = 4.0  # and so long for the lists of its own news, where it has any: they may make the search needless
MOST_PASSAGES = 22  # in one question
SAME_DAY = 8  # so many articles of its own with one day were given that day by a machine: old ones, put out again
MOST_STEPS = 4  # small steps of its products in one answer: ten of them hide the one thing that matters
MOST_OLDER, MOST_COMPARED = (
    150,
    24,
)  # of its own older news are kept for that, and so many that speak of the same matter are compared
_FAIRS = re.compile(
    r"/(?:[\w-]*events?|eventos|eventi|[ée]v[ée]nements|veranstaltungen|webinars?|agenda|calendar|kalender)(?:[/ ]|$)",
    re.I,
)
SAME_DAYS = 3  # two websites that tell the same with days so near to each other prove its day
ENOUGH = 2  # so many new things on its own website, and no search is paid for: an answer has room for ten
MOST_FOUND = 50  # results of the one search; it also looks at the time before these days, for what was told there is no news any more
BEFORE_DAYS = 35  # so far back; further back would leave too little room for what is new
MOST_READ, MOST_CHECKED = 10, 10  # results of the search that the model reads, and pages opened behind them
CHECK_LETTERS = 700  # of a page for the second look
#: What one stranger alone may not tell. A new product or a prize the company would tell itself, or more than one would write about it: alone it is mostly old
#: news or an advertisement. And nobody is said to be in trouble by one stranger.
NOT_BY_ONE = ("launch", "award", "trouble")
NOBODY_THERE = "no such site"  # what the reader says when an address leads nowhere
NO_COMPANY = (NOBODY_THERE, PARKED)  # then news about somebody of the same name is no news of this company
_MANY_LANDS = frozenset(
    ["united", "south", "north", "east", "west", "republic", "islands", "saint"]
)  # these words name several lands
MOST_OPENED = 4  # articles of its own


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
    late: bool = False  # its own news did not come in time: keep this answer for a short while only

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


@dataclass(frozen=True)
class _Behind:
    """What was found at an address that the search has shown."""

    passage: Passage | None = None  # what the page says, when it can prove something
    shut: bool = False  # it could not be read
    no: str = ""  # why it proves nothing


class _Run:
    """One question."""

    def __init__(self, website: str, days: int, model: Model, search: Search | None) -> None:
        self.website, self.days, self.model, self.search = website, days, model, search
        self.since, self.until = window(days)
        self.began, self.reader, self.pool = time.monotonic(), site.Memory(), ThreadPoolExecutor(24)
        self.its = own.Its(website, Page(f"https://{website}/"), read(""), own.called(read(""), website))
        self.known = question.Known(self.its.name)
        self.unit = self.known  # whether it is only a part of a group: that is asked where it has open jobs
        self.ends = LAST_SECONDS
        self.late = False
        self.looked: dict[str, None] = {}
        self.newest: date | None = None  # its own newest news, also when it is older than these days
        self.enough: Future[bool] = Future()  # does its own website list so much that is new?
        self.found: list[web.Found] = []  # what the search has shown
        self.opening: dict[str, Future[_Behind]] = {}  # the pages behind the search, while the model reads
        self.older: list[Passage] = []  # its own news from before these days
        self.sooner: list[web.Found] = []  # and what others told before them
        self.refused: list[question.Event] = []
        self.model.until = self.began + WHOLE
        if self.search:
            self.search.until = self.began + WHOLE

    # The answer.

    def answer(self) -> Answer:
        fronting = self._start(self._front)
        self._until(fronting, FRONT_SECONDS, None)
        if self.its.page.reason in NO_COMPANY:
            return self._say([])
        news, hiring = self._start(self._own_news, fronting), self._start(self._jobs, fronting)
        others = [self._start(self._hacker_news, news), self._start(self._gdelt)]
        if self.search:
            others.append(self._start(self._web_search, fronting))
        self._until(fronting, SLOWEST_FRONT, None)
        if not fronting.done():
            self.ends = SLOWEST_FRONT
        if self.its.page.reason == PARKED:  # it was slow to say so
            return self._say([])
        mine = self._its_own(news, self.ends, [])
        theirs = [one for some in others for one in self._until(some, self.ends, [])]
        try:
            events = self._events(self._chosen(mine, theirs))
            if not events and self.search and not self.search.count and not self.model.trouble and self.its.page.text:
                # what looked like news on its own website was none, advice for its customers mostly: now the search that was spared is worth its money
                events = self._events(self._chosen([], self._search_for_news()))
        except KeyRefused:
            raise
        except Exception as error:  # an answer in a shape nobody expects: the open jobs are still told
            _log.error("the news could not be read: %s", type(error).__name__)
            events = []
        listed = self._until(hiring, self.ends, None)
        board = self._wait(self._start(self._hiring, *listed), 1.0, None) if listed else None
        events.sort(key=lambda one: (one.weight == "high", one.sure, one.day), reverse=True)
        steps = [one for one in events if one.kind == "launch" and one.weight != "high"]
        events = [one for one in events if one not in steps[MOST_STEPS:]]
        signals = [self._signal(one) for one in events[: MOST_SIGNALS - bool(board)]]
        if board:
            signals.append(board)
        signals.sort(key=lambda one: one.date, reverse=True)
        return self._say(signals)

    def _front(self) -> None:
        """Its front page. Until that is here, the address has to do as its name. A slow website gets more time, but not without an end."""
        with one_website():
            self.its = own.front(self.website, self.reader)
        if self.its.page.text:
            self.known = question.Known(self.its.name)
        self.ends = min(LAST_SECONDS, max(1.5, time.monotonic() - self.began) + READ_SECONDS)

    @property
    def soon(self) -> float:
        """When the parts of a source have to be there, so that the source itself is not too late with all it has."""
        return self.ends - 0.4

    def _events(self, passages: list[Passage]) -> list[question.Event]:
        if not passages:
            return []
        about = self.its.about[:500] if self.its.page.text else "(cannot be read)"
        place = ", ".join(
            dict.fromkeys(one for one in (*self.its.towns[:3], self.known.town, self.known.country) if one)
        )
        head = (
            f"Company: {self.known.name or self.its.name}, website {self.website}\nIt does: {self.known.trade or '(see its front page)'}\n"
            f"It is in: {place or '(not known)'}\nIts front page says: {about}"
        )
        if self.known.group:
            head += f"\nThis is only the unit of the group {self.known.group} in {self.known.land or place}. News of the group itself, or of its units elsewhere, is news of another company."
        asked = question.Asked(head, passages, self.names, self.since, self.until)
        letters = LETTERS if len(passages) < 6 else 350
        events = question.ask(self.model, asked, letters)
        if events is None:  # busy for a moment: once more
            events = question.ask(self.model, asked, letters) or []
        good: list[question.Event] = []
        for one in events:
            if one.no:
                self.refused.append(one)
            elif twin := next((other for other in good if question.alike(one, other)), None):
                twin.told += [it for it in one.told if it not in twin.told]
            else:
                good.append(one)
        checking = self._start(self._told_before, good)
        ends = time.monotonic() - self.began + OPEN_SECONDS
        for one in good:
            if not any(it.firm or it.whole for it in one.told):
                self._open_up(one, ends)
        self._look_again(head, [one for one in good if not one.no and (one.doubt or not self._by_itself(one))])
        self._wait(checking, 3.0, None)
        self.refused += [one for one in good if one.no]
        return [one for one in good if not one.no]

    @staticmethod
    def _by_itself(event: question.Event) -> bool:
        """Does the company itself tell it?"""
        return any(one.where != WEB for one in event.told)

    def _open_up(self, event: question.Event, ends: float) -> None:
        """What stands only in the results of the search needs one of their pages, opened, with a day of its own."""
        why = ""
        real: list[Passage] = []
        for one in event.told:
            behind = (
                self._until(self.opening[one.url], ends, _Behind(shut=True))
                if one.url in self.opening
                else _Behind(one if one.whole else None, shut=not one.whole)
            )
            if behind.shut and self._bears_its_day(one):
                behind = _Behind(one)
            if behind.passage:
                real.append(behind.passage)
            why = why or behind.no
            if behind.no.startswith("public since"):
                event.no = behind.no
        others, same_days = self._told_elsewhere(event, ends)
        if not real and same_days:
            real = [replace(event.best, firm=False)]
        real += others
        if not real:
            event.no = event.no or why or "no page that can be opened gives its day"
        event.told = sorted(real, key=lambda one: not one.whole) or event.told
        opened = any(one.whole for one in event.told)  # two that nobody could open are no more than likely
        event.seen = len({registrable(one.url) for one in self._witnesses(event)}) if opened else 0
        if event.kind in NOT_BY_ONE and len({registrable(one.url) for one in event.told}) + event.seen < 2:
            event.no = event.no or f"only one website of others tells of this {event.kind}"

    def _witnesses(self, event: question.Event) -> list[web.Found]:
        """Pages of other websites that surely tell the very same, by what the search shows of them."""
        told = {registrable(one.url) for one in event.told}
        return [
            one
            for one in self.found
            if not web.is_silent(registrable(one.url))
            and registrable(one.url) not in told
            and question.also_tells(event, one.title, one.text, self.names)
        ]

    def _told_elsewhere(self, event: question.Event, ends: float) -> tuple[list[Passage], bool]:
        """The opened pages of other websites that tell the very same, and whether one of those that are shut has the same days: two websites are seldom given
        the same wrong day. A page from before these days ends it."""
        opened, same_days = [], False
        is_list = urlsplit(event.best.url).path.rstrip("/").rsplit("/", 1)[-1].lower() in own.LISTS
        for one in self._witnesses(event):
            there = self._until(self.opening[one.url], ends, _Behind()) if one.url in self.opening else _Behind()
            if there.passage:
                opened.append(there.passage)
            elif there.no.startswith("public since"):
                event.no = event.no or there.no
            elif one.day and abs((one.day - event.day).days) <= SAME_DAYS and not is_list:
                same_days = True
        return opened, same_days

    def _bears_its_day(self, one: Passage) -> bool:
        """A page that we may not open. The day that the search gives is often wrong, so it counts only where the address or the text of the page names it too."""
        path = re.search(r"/(20\d\d)[/-]?(\d\d)(?:[/-]?(\d\d))?(?!\d)", urlsplit(one.url).path)
        if path and path[3]:
            return abs(int(path[3]) - one.day.day) <= 1 and (int(path[1]), int(path[2])) == (
                one.day.year,
                one.day.month,
            )
        if path and (int(path[1]), int(path[2])) == (one.day.year, one.day.month):
            return one.day.replace(day=1) >= self.since - timedelta(
                days=3
            )  # only the month: then all of it has to be new
        spoken = named(f"{one.title} {one.text}")
        return any(abs((day - one.day).days) <= 3 for day in spoken) and min(spoken) >= self.since

    def _look_again(self, head: str, events: list[question.Event]) -> None:
        """The second look, all of them in one question. Without an answer nobody has looked, and they are left out."""
        if not events:
            return
        texts = [f"{web.around(one.best.text, self.names, CHECK_LETTERS)} {one.best.before[:300]}" for one in events]
        looks = question.look(self.model, head, self.since, events, texts)
        for at, event in enumerate(events):
            seen = looks[at] if looks else None
            if not seen:
                event.no = "nobody could look at it again"
            elif seen.company == "other" or (seen.company == "open" and not self._by_itself(event)):
                event.no = f"a second look: {seen.company} company"
            elif not seen.happened:
                event.no = "a second look: it did not happen"
            elif seen.earlier:
                event.no = f"public since {seen.earlier}"

    def _told_before(self, events: list[question.Event]) -> None:
        """What is told of these days is news, unless an older page tells the very same: one of its own, or one of others that the search has shown."""
        older: list[Passage | web.Found] = [
            one
            for one in self.sooner
            if any(question.also_tells(event, one.title, one.text, self.names) for event in events)
        ][: MOST_COMPARED // 2]
        older += [
            one
            for one in self.older
            if any(question.touches(event, one.title, one.text, self.names) for event in events)
        ]
        del older[MOST_COMPARED:]
        for event, pages_ in zip(events, question.same(self.model, events, older, self.names) or [], strict=False):
            if old := next(
                (older[at] for at in pages_ if question.also_tells(event, older[at].title, older[at].text, self.names)),
                None,
            ):
                event.no = f"told before: {old.url}"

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
            elif self.its.page.reason == PARKED:
                why = f"{PARKED}, so nobody can say which news is about its company"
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
            late=self.late,
        )

    # Its own website.

    def _get(self, url: str) -> Page:
        with one_website():
            return self.reader.get(url)

    def _own_news(self, fronting: Future[None]) -> list[Passage]:
        """Its feeds and its pages of news; the site map where neither says anything. All pages of one website wait in one polite line, so none is asked for
        that would tell nothing more."""
        fronting.result()
        its, page = self.its, self.its.page
        if not page.text:
            self._is_enough([], last=True)
            return []
        self.looked["its website"] = None
        found, more = of_list(page.text, page.url, its.homes), list[str]()
        feeds, places = own.feeds(page, its.homes), own.news_pages(page, its.sheet, its.homes)
        self._is_enough(found, last=not feeds and not places)
        for url, future in [(url, self._start(self._get, url)) for url in [*feeds, *places]]:
            there = self._its_own(future, self.soon - 1.5, Page(url))
            some = self._entries(there)
            if some:
                self.looked["its news page"] = None
            if not is_feed(there.text):
                more += own.feeds(there, its.homes)
            found += some
            self._is_enough(found)
        bare_new = [one for one in found if self.since <= one.day <= self.until and len(one.text) < 200]
        if not feeds and (len(bare_new) > 1 or not found):  # a feed says more than headlines, and in one page
            usual = [own.usual_feed(page)] if not found else []
            for url in list(dict.fromkeys(one for one in [*more, *usual] if one))[:2]:
                some = self._entries(self._its_own(self._start(self._get, url), self.soon - 1.5, Page(url)))
                if some:
                    self.looked["its news page"] = None
                found += some
        found = [one for one in found if bare(one.url) != bare(page.url) or one.firm]
        if not [one for one in found if one.firm or one.url != one.page]:
            found += self._by_site_map()
        self.newest = max((one.day for one in found if one.day <= self.until), default=None)
        self.older = sorted(
            (one for one in found if one.day < self.since and one.firm), key=lambda one: one.day, reverse=True
        )[:MOST_OLDER]
        self._is_enough(found, last=True)
        return self._read_on(self._new(found))

    def _is_enough(self, found: list[Passage], last: bool = False) -> None:
        """Says so as soon as it is certain, for the search waits for it. Only news is counted, neither small steps of its products nor a list of its fairs."""
        new = [
            one
            for one in self._new(found)
            if not question.in_changes(one) and not _FAIRS.search(f"{urlsplit(one.url).path} {urlsplit(one.page).path}")
        ]
        if (last or len(new) >= ENOUGH) and not self.enough.done():
            self.enough.set_result(len(new) >= ENOUGH)

    def _entries(self, page: Page) -> list[Passage]:
        if not page.text:
            return []
        some = of_feed(page.text, page.url) if is_feed(page.text) else of_list(page.text, page.url, self.its.homes)
        return [one if registrable(one.url) in self.its.homes else replace(one, firm=False) for one in some]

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
            listed += own.of_map(self._its_own(future, self.soon - 2.5, Page("")).text)
        below = [
            link
            for link, day in listed
            if link.split("?")[0].endswith((".xml", ".gz")) and (not day or day >= self.since)
        ]
        below.sort(key=lambda link: own.TELLS.search(link) is None)
        for future in [self._start(self._get, one) for one in below[:2] if one.endswith(".xml")]:
            listed += own.of_map(self._its_own(future, self.soon - 2.5, Page("")).text)
        self.looked["its site map"] = None
        opening = [self._start(self._article, link, OWN) for link in own.changed(listed, self.since, self.its.homes)]
        return [one for future in opening if (one := self._its_own(future, self.soon - 0.5, None))]

    def _article(self, url: str, where: str) -> Passage | None:
        page = self._get(url)
        if not page.text or pages.asks_for_a_human(page.text):
            return None
        return of_article(page.text, page.url, where, () if where == OWN else self.names)

    def _read_on(self, new: list[Passage]) -> list[Passage]:
        """Opens the articles of which we know too little, or whose day is not certain. The article decides."""
        short = [one for one in new if one.url != one.page and (not one.firm or len(one.text) < 200)]
        short.sort(key=lambda one: (registrable(one.url) not in self.its.homes, question.in_changes(one)))
        del short[MOST_OPENED:]
        opening = {one.url: self._start(self._article, one.url, OWN) for one in short}
        read_on = []
        for one in new:
            whole = self._its_own(opening[one.url], self.soon, None) if one.url in opening else None
            if whole and self.since <= whole.day <= self.until:
                read_on.append(
                    replace(
                        whole,
                        title=whole.title if len(whole.title) > 12 else one.title,
                        day=min(whole.day, one.day)
                        if one.firm and same_headline(whole.title, one.title)
                        else whole.day,
                    )
                )
            elif one.firm and not whole:
                read_on.append(one)
        return read_on

    # Its open jobs.

    def _jobs(self, fronting: Future[None]) -> tuple[list[jobs.Job], str] | None:
        """All its open jobs, and the page that shows them."""
        fronting.result()
        its, page = self.its, self.its.page
        if not page.text:
            return None
        found, where = jobs.its_boards(jobs.boards(page.text, page.url), its.names, alone=False), page.url
        places, been = own.job_pages(page, its.sheet, its.homes), {page.url}
        for _ in range(3):
            if found or not places:
                break
            url = places.pop(0)
            been.add(url)
            there = self._get(url)
            if there.text:
                found, where = jobs.its_boards(jobs.boards(there.text, there.url), its.names, alone=True), there.url
                places = [one for one in own.job_pages(there, read(there.text), its.homes) if one not in been] + places
        lists = [reading.result() for reading in [self._start(self._listed, one) for one in found]]
        if None in lists:  # without one of them the number would be wrong
            return None
        some = jobs.together(one for one in lists if one)
        if some:
            self.unit = question.known(self.model, self.website, its.name, its.about)
            self.looked["its open jobs"] = None
        return some, found[0].page if len(found) == 1 else where

    def _listed(self, board: jobs.Board) -> list[jobs.Job] | None:
        """The jobs of one board; None when it is there and cannot be read."""
        data = self._get(board.data)
        if data.reason == "too big" and board.service == "ashby":  # made for programs, and in one piece however long
            with contextlib.suppress(post.Trouble):
                rows = post.ask("the job board", board.data, {}, None, seconds=6, turns=1)
                data = replace(data, text=json.dumps(rows))
        return [] if data.reason == "not found" else jobs.open_jobs(board, data.text)

    def _hiring(self, some: list[jobs.Job], page: str) -> Signal | None:
        """One signal for all open jobs. A group often has one board for all its units: that of a unit counts only where every job is in its own town or land."""
        if self.unit.group:
            here = [
                one
                for one in (self.unit.town, *self.unit.land.split())
                if len(one) > 3 and flat(one) not in _MANY_LANDS
            ]
            if not all(any(web.has(flat(one.place), name) for name in here) for one in some):
                return None
        if not (said_of := jobs.hiring(some, self.since, self.until)):
            return None
        what, why, day, newest = said_of
        source, title = (newest.url, newest.title) if len(some) == 1 else (page, f"Open jobs at {self.known.name}")
        return Signal("hiring", f"{self.known.name} {what}.", why, day.isoformat(), source, title, "sure")

    # What others say.

    def _hacker_news(self, news: Future[list[Passage]]) -> list[Passage]:
        """What its makers show there, and its own pages that are talked about, where its website itself has told us nothing."""
        stories = web.hacker_news(self.website, self.since)
        self.looked["Hacker News"] = None
        found = [one for story in stories if (one := web.of_hacker_news(story))]
        links = [
            str(one["url"])
            for one in stories
            if not re.match(r"(?:Show|Launch) HN\b", str(one.get("title")))
            and len(bare(str(one["url"]))) > len(self.website) + 3
        ]
        if not links or self._until(news, self.soon - 1.5, []):
            return found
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

    def _web_search(self, fronting: Future[None]) -> list[Passage]:
        """One broad search for the news about it, in these days and some time before them. The model reads what the search shows of the pages of these days,
        while the pages themselves are opened."""
        assert self.search
        self._until(fronting, NAME_SECONDS, None)
        if self.its.page.reason in NO_COMPANY:
            return []
        if not self.its.page.text:  # the address alone is a poor name
            guess = question.guessed(self.model, self.website)
            if not self.its.page.text:  # it may have come meanwhile, and knows better
                self.known = guess
                if not (guess.trade and guess.town):  # nobody knows it: then no page could be shown to be about it
                    return []
        elif self._wait(self.enough, NEWS_SECONDS, False):
            return []
        return self._search_for_news()

    def _search_for_news(self) -> list[Passage]:
        assert self.search
        name = self.known.full or self.known.name
        said = self.its.about[:350] if self.its.page.text else self.known.trade
        about = (
            f"News about the company {name}, whose website is {self.website} ({said}). Wanted are reports and announcements of something that happened there: money, "
            "deals, orders, partners, new products, places or leaders, awards, results, trouble, fairs. Not wanted are company directories, share prices, job adverts, "
            "and others of a similar name."
        )
        since = self.since - timedelta(days=BEFORE_DAYS)
        every = web.fresh(self.search, f"{name} {self.website} news", since, self.until, MOST_FOUND, about)
        found = [one for one in every if not one.day or one.day >= self.since]
        self.sooner = [one for one in every if one.day and one.day < self.since - timedelta(days=1)]
        if not self.search.trouble:
            self.looked["web search"] = None
        good = web.worth_reading(found, self.its, self.known, self.names, self.since, self.until, MOST_READ)
        self.found = found
        self.opening = {one.url: self._start(self._behind, one) for one in good[:MOST_CHECKED]}
        return [
            Passage(
                one.url,
                one.title[:200],
                web.around(one.text, self.names, 1_200),
                one.day,
                OWN if self._is_own(one.url) else WEB,
                firm=False,
            )
            for one in good
            if one.day
        ]

    def _behind(self, one: web.Found) -> _Behind:
        """The page behind a result: its own day, and its own words about this company."""
        page = self._get(one.url)
        if not page.text or pages.asks_for_a_human(page.text):
            return _Behind(shut=True)
        where = OWN if self._is_own(one.url) else WEB
        told = of_article(page.text, page.url, where, () if where == OWN else self.names, far=True)
        path = urlsplit(one.url).path.strip("/").lower()
        if not told or path.rsplit("/", 1)[-1] in own.LISTS or len(path) < 4 > len(urlsplit(one.url).query):
            return _Behind(no="its page gives no day, or is no article about it")
        if where == OWN and not TELLS.search(urlsplit(one.url).path) and not day_of_article(page.text, page.url):
            return _Behind(no="a page of its own that is no news")
        if where == WEB and is_paid_for(page.text):
            return _Behind(no="somebody paid for this article")
        if one.day and abs((told.day - one.day).days) > 3 and told.day >= self.until - timedelta(days=3):
            return _Behind(no="its page has a new day whenever it is asked")
        if not self.since <= told.day <= self.until:
            return _Behind(no=f"public since {told.day}" if told.day < self.since else "its page has a day to come")
        return _Behind(told)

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
                if (len(name) > 3 or name == self.known.name)  # "Up" is anybody where it is not all of the name
                and not (question.joined(name) != whole and whole.startswith(question.joined(name)))
            )
        )

    def _is_own(self, url: str) -> bool:
        """Its own page? Of a group's website only the part that belongs to this unit."""
        if registrable(url) not in self.its.homes:
            return False
        part = re.match(r"/([a-z]{2}(?:-[a-z]{2})?)(?:/|\.|$)", urlsplit(self.its.page.url).path)
        return not (self.known.group and part) or urlsplit(url).path.startswith(f"/{part[1]}")

    def _read_all(self, good: list[web.Found]) -> list[Passage]:
        """The pages behind the results, each with its own day and its own words about this company. One that cannot be opened counts for nothing, and nobody
        waits long for the slowest."""
        ends = min(self.soon, time.monotonic() - self.began + 2 * OPEN_SECONDS)
        opening = [self._start(self._other, one) for one in good]
        return [one for future in opening if (one := self._until(future, ends, None))]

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
        """What goes into the question: each page once, its own first. Neither lessons nor looks back."""
        kept: dict[str, Passage] = {}
        good = [
            [one for one in some if not is_recap(one.title) and not is_lesson(one.title)] for some in (mine, theirs)
        ]
        good[0].sort(key=question.in_changes)  # what it announces comes before the small steps of its products
        days = Counter(one.day for one in good[0] if not question.in_changes(one))
        good[0] = [one for one in good[0] if days[one.day] < SAME_DAY or question.in_changes(one)]
        for one in [*good[0][: MOST_PASSAGES - MOST_READ], *good[1]]:
            kept.setdefault(bare(one.url) if one.url != one.page else f"{one.url} {one.title}", one)
        return list(kept.values())[:MOST_PASSAGES]

    # Waiting.

    def _start(self, what: Callable[..., T], *given_to: Any) -> Future[T]:
        return self.pool.submit(what, *given_to)

    def _until(self, future: Future[T], second: float, instead: T) -> T:
        """What came until that second of the question."""
        return self._wait(future, self.began + second - time.monotonic(), instead)

    def _its_own(self, future: Future[T], second: float, instead: T) -> T:
        """The same for its own news, which an answer that says "nothing" speaks of."""
        came = self._until(future, second, instead)
        self.late = self.late or not future.done()
        return came

    def _wait(self, future: Future[T], seconds: float, instead: T) -> T:
        """What came in time. A page that breaks the reader costs a passage, never the answer."""
        try:
            return future.result(timeout=max(0.05, seconds))
        except TimeoutError:
            return instead
        except KeyRefused:
            raise
        except Exception as error:
            _log.error("a page broke the reader: %s", type(error).__name__)
            return instead
