"""From the seller's own website to the companies that have a fresh reason to buy from it.

    finder = Finder.from_env()
    answer = finder.find("your-company.com", days=14)
    for one in answer.companies:
        print(one.company, one.date, one.why, one.source)

The way:

    1  its own website: what it sells, to whom, where, and which events make somebody need exactly that within weeks
    2  one web search for each of these events, in these days only, and the free registers where they fit the trade; a quick look sorts the headlines
    3  what is left is read: which company, what happened, which sentence proves it
    4  every company is examined alone: its page is opened and has to give a day of these days; its own website is looked for and proved; a second look asks
       whether it is a possible customer and whether the need follows from the event; and what was told before these days is thrown out

A wrong company costs more than a missing one: whatever is in doubt is left out, and nobody is a good answer."""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable, Iterable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import date, timedelta
from typing import Any, TypeVar
from urllib.parse import urljoin, urlsplit

from whorunsit import pages
from whorunsit.find import NotAWebsite, _start
from whorunsit.lines import read
from whorunsit.web import Page, one_website, registrable

from people_finder import site
from people_finder.model import Model
from people_finder.post import WHOLE
from people_finder.question import fold
from people_finder.search import KeyRefused, Search
from signal_finder import own, web
from signal_finder.days import named, window
from signal_finder.passages import LATER_PAGE, WEB, Passage, is_lesson, is_paid_for, is_recap, of_article
from signal_finder.question import Event, _marks, also_tells, joined, numbers_in, same, touches
from signal_finder.web import Found

from . import question, registers, seller
from .question import Selling, Story, key, names_company, same_company

__all__ = ["Answer", "Company", "Finder", "NotAWebsite", "Seller"]
T = TypeVar("T")
_log = logging.getLogger("buyer_finder")

USUAL_DAYS, MOST_DAYS, MOST_COMPANIES = 14, 30, 10
# Seconds from the start for the front page of the seller, then for its other pages; and from the start until the last look begins with what is there.
FRONT_SECONDS, INNER_SECONDS, LAST_SECONDS = 10.0, 1.8, 22.5
MOST_FOUND = 50  # results of one search: it costs the same as one with ten
MOST_SIFTED = 32  # headlines of one search that go before the model
MOST_READ, AT_ONCE = 7, 4  # stories of one search that are read, and so many in one question
MOST_EXAMINED = 20  # companies that are examined one by one
MOST_PAGES = 5  # that tell the same story are tried, until one gives its day
BEFORE_DAYS = 400  # so far back we look whether it was told before
NOBODY_THERE = "no such site"
SHUT = "its page cannot be opened"
MOST_AT_WORK = 200  # threads: nearly all of them wait for a page
MOST_TRIED = 4  # websites that could be the company's own
_ENDINGS = {"GB": ("com", "co.uk"), "IN": ("com", "in"), "DE": ("com", "de"), "FR": ("com", "fr"), "NL": ("com", "nl")}
#: What companies put behind their name in an address: mineralystx.com, acmehealth.com.
_BEHIND = re.compile(
    "labs|health|medical|pharma|therapeutics|group|tech|technologies|software|global|bank|energy|foods|robotics|security|online|studios|systems"
)
#: A new boss or a new product is a weaker reason than money, a lease or a plant: it never counts as sure, and comes last.
_WEAKER = ("leadership", "launch")
_WORTH = {"direct": 0, "likely": 1}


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
    trouble: str = (
        ""  # there is nobody, and the model or the search was out of order: ask again, and do not keep this answer
    )

    def __bool__(self) -> bool:
        return self.found

    def as_dict(self) -> dict[str, Any]:
        return {**asdict(self), "companies": [asdict(one) for one in self.companies], "looked_at": list(self.looked_at)}


class Finder:
    """One model and one search. Can be used by many threads."""

    def __init__(self, model: Model, search: Search | None = None) -> None:
        self.model, self.search = model, search

    @classmethod
    def from_env(cls) -> Finder:
        if not (model := Model.from_env()):
            raise ValueError(
                "a model is needed: set GEMINI_API_KEY (free at aistudio.google.com), or see people_finder/model.py for others"
            )
        return cls(model, Search.from_env())

    def find(
        self, website: str, days: int = USUAL_DAYS, search: Search | None = None, use_search: bool = True
    ) -> Answer:
        """Who has had a reason to buy from the company with this website in the last `days` days (1 to 30)? `search` is another one for this question only.
        Without any search only the official registers are asked. Raises `NotAWebsite` when `website` is none, and ValueError when `days` is out of bounds."""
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
        self.began, self.reader, self.pool = time.monotonic(), site.Memory(), ThreadPoolExecutor(MOST_AT_WORK)
        self.its = own.Its(website, Page(f"https://{website}/"), read(""), own.called(read(""), website))
        self.selling: Selling | None = None
        self.shown: list[Found] = []  # everything the searches have shown of these days
        self.opening: dict[str, Future[Page]] = {}
        self.looked: dict[str, None] = {}
        self.stories: list[Story] = []
        self.read: list[set[str]] = []  # the headlines that were read
        self.examining: list[Future[None]] = []
        self.lock = threading.Lock()
        self.model.until = self.began + WHOLE
        if self.search:
            self.search.until = self.began + WHOLE

    # The answer.

    def answer(self) -> Answer:
        text = self._own_words()
        if self.its.page.reason == NOBODY_THERE:
            return self._say([], "there is no website at this address")
        if not text:
            return self._say([], "your website cannot be read, so nobody knows what you sell")
        self.looked["your website"] = None
        self.selling = question.understand(self.model, self.website, text) or question.understand(
            self.model, self.website, text
        )
        if not self.selling:
            return self._say([], "what you sell could not be read from your website")
        if self.selling.sells_to != "companies" or not self.selling.occasions:
            return self._say(
                [],
                "by its website it sells to private people, and this question is for those who sell to companies"
                if self.selling.sells_to == "people"
                else "your website does not say clearly what you sell to companies",
            )
        occasions = self.selling.occasions if self.search else ()
        following = [self._start(self._follow, one) for one in [*occasions, None]]
        for one in following:
            self._until(one, LAST_SECONDS, None)
        for one in list(self.examining):
            self._until(one, LAST_SECONDS, None)
        kept = self._chosen([one for one in list(self.stories) if not one.no and one.need])
        kept.sort(
            key=lambda one: (
                one.kind in _WEAKER,
                -one.strength,
                _WORTH[one.need],
                not self._is_sure(one),
                -one.day.toordinal(),
            )
        )
        return self._say(kept[:MOST_COMPANIES])

    def _chosen(self, some: list[Story]) -> list[Story]:
        """Those that stand the last look. Without an answer nobody has looked, and nobody is named."""
        assert self.selling
        if not some:
            return []
        if not (question.choose(self.model, self.selling, some) or question.choose(self.model, self.selling, some)):
            return []
        return [one for one in some if not one.no]

    def _say(self, stories: list[Story], why: str = "") -> Answer:
        some = [
            Company(
                question.short(one.company),
                one.website,
                one.what,
                one.kind,
                one.day.isoformat(),
                one.page.url,
                self._title(one),
                one.why,
                "sure" if self._is_sure(one) else "likely",
            )
            for one in stories
        ]
        if not some and not why:
            why = f"nobody with a reason that could be proved was found in the last {self.days} days"
        trouble = "" if some else self.model.trouble or (self.search.trouble if self.search else "")
        about = self.selling
        return Answer(
            website=self.website,
            seller=Seller(self.website, about.what if about else "", about.buyers if about else ""),
            days=self.days,
            found=bool(some),
            companies=tuple(some),
            looked_at=tuple(self.looked),
            why=why,
            searches=self.search.count if self.search else 0,
            cost_usd=round(self.model.usd + (self.search.usd if self.search else 0), 6),
            model_usd=round(self.model.usd, 6),
            seconds=round(time.monotonic() - self.began, 2),
            trouble=trouble,
        )

    @staticmethod
    def _title(one: Story) -> str:
        """The headline of its page. One that names a person is left out, for this answer names nobody."""
        title = question.plain_marks(one.page.title)[:160]
        return web.host(one.page.url) if question.names_person(title, one.people, one.company) else title

    @staticmethod
    def _is_sure(one: Story) -> bool:
        """An official register or the company itself says so, or two websites that have nothing to do with each other."""
        if one.kind in _WEAKER:
            return False
        return one.firm or one.witnesses > 0 or registrable(one.page.url) == registrable(one.website)

    # The seller.

    def _own_words(self) -> str:
        """The words of its own website. Where it cannot be opened, what the search shows of it."""
        fronting = self._start(self._front)
        self._until(fronting, FRONT_SECONDS, None)
        if self.its.page.reason == NOBODY_THERE:
            return ""
        whole = " ".join(self.its.sheet.lines)
        others: list[Page] = []
        if whole:
            ends = time.monotonic() - self.began + INNER_SECONDS
            asked = [self._start(self._get, url) for url in seller.inner_pages(self.its)]
            others = [self._until(one, ends, Page("")) for one in asked]
        text = seller.text_of(self.its, others) if whole else ""
        if len(text) < 500 and self.search:
            said_there = self.search.find(
                f"{self.website} what the company sells, its services and customers", self.website, 8
            )
            text += "\n\n" + "\n".join(
                f"From {urlsplit(one.url).path or '/'}: {question.plain_marks(one.title)}. {question.plain_marks(one.text)[:900]}"
                for one in said_there
                if registrable(one.url) == registrable(self.website)
            )
        return text if len(text.strip()) > 200 else ""

    def _front(self) -> None:
        with one_website():
            self.its = own.front(self.website, self.reader)

    def _front_of(self, website: str) -> own.Its:
        with one_website():
            return own.front(website, self.reader)

    # The news.

    def _follow(self, occasion: question.Occasion | None) -> None:
        """One search, or without an occasion the registers: its good stories are read, and every company in them is examined at once. Nobody waits for the others."""
        assert self.selling
        good = [one for one in (self._search_for(occasion) if occasion else self._registers()) if self._is_new(one)]
        good = good[:MOST_READ]
        for one in good:
            self._open(one.url)
        parts = [good[at : at + AT_ONCE] for at in range(0, len(good), AT_ONCE)]
        for part in [self._start(question.read, self.model, one, self.until, self.selling.big) for one in parts]:
            for story in self._until(part, LAST_SECONDS, []):
                if self._is_wanted(story):
                    self.examining.append(self._start(self._examine, story))

    def _is_new(self, one: Found) -> bool:
        """Of one event only one story is read: the others are its witnesses."""
        words = {word for word in fold(one.title).split() if len(word) > 3 or word.isdigit()}
        with self.lock:
            if any(len(words & other) >= max(3, 0.6 * min(len(words), len(other))) for other in self.read):
                return False
            self.read.append(words)
            return True

    def _search_for(self, occasion: question.Occasion) -> list[Found]:
        assert self.search and self.selling
        about = (
            f"News of these days about one company that is of this kind: {self.selling.buyers} Wanted: {occasion.event}, told by the company itself or by a newspaper. "
            "Not wanted: market reports, lists of many companies, guides, share prices, job adverts, older events."
        )
        every = web.fresh(self.search, occasion.query, self.since, self.until, MOST_FOUND, about)
        if every:
            self.looked["web search"] = None
        good = self._worth_sifting(every)
        self.shown += good
        return question.sift(self.model, self.selling, occasion.event, good[:MOST_SIFTED]) or []

    def _registers(self) -> list[Found]:
        assert self.selling
        every = registers.news(self.selling.medicine, self.selling.lands, self.since, self.until)
        if every:
            self.looked["the registers of the FDA"] = None
        self.shown += every
        return question.sift(self.model, self.selling, "", every[:80], 0) or []

    def _worth_sifting(self, some: Iterable[Found]) -> list[Found]:
        """Without what cannot be a proof, what is older by its own address or words, and what tells the same headline again."""
        kept: dict[str, Found] = {}
        for one in some:
            path, title = urlsplit(one.url).path, question.plain_marks(one.title)
            if _is_no_proof(one.url) or registrable(one.url) == registrable(self.website) or len(path) < 4:
                continue
            if not one.day or not self.since <= one.day <= self.until or one.url.lower().endswith(".pdf"):
                continue
            if LATER_PAGE.search(one.url) or is_recap(title) or is_lesson(title) or web._HARDLY.search(title):
                continue
            if (its := _day_in(one.url)) and its < self.since - timedelta(days=2):
                continue
            if (days := named(f"{title} {one.text[:700]}")) and max(days) < self.since - timedelta(days=1):
                continue
            kept.setdefault(" ".join(fold(title).split()[:9]), one)
        return sorted(kept.values(), key=lambda one: bool(_SHUT.match(registrable(one.url))))

    def _is_wanted(self, story: Story) -> bool:
        """Each company once, and not the seller."""
        assert self.selling
        story.firm = "api.fda.gov" in story.page.url or "accessdata.fda.gov" in story.page.url
        with self.lock:
            kept = [one for one in self.stories if not one.no]
            self.stories.append(story)
            if not story.no:
                mine = joined(self.website.partition(".")[0])
                if same_company(story.company, self.selling.name) or key(story.company) == mine:
                    story.no = "the seller itself"
                elif any(same_company(story.company, one.company) for one in kept):
                    story.no = "named already"
                elif len(kept) >= MOST_EXAMINED:
                    story.no = "no room"
            return not story.no

    # One company.

    def _examine(self, story: Story) -> None:
        """Everything that has to hold before it is named. `no` says what does not, `need` that everything does."""
        assert self.selling
        for website in [story.told_site, *_guesses(story)]:
            if web.host(f"https://{website}/") and "." in website:
                self._start(self._front_of, website)  # it will be asked for in a moment
        self._prove_day(story)
        if story.no:
            return
        self._find_website(story)
        seen = question.look(self.model, self.selling, story, self.since, self.until)
        story.no = self._judged(story, seen)
        if story.no or not seen:
            return
        story.no = self._look_around(story)
        if not story.no:
            story.why, story.need, story.does = seen.why, seen.need, seen.does

    def _judged(self, story: Story, seen: question.Look | None) -> str:
        """What the second look has against it, or nothing."""
        if not seen:
            return "nobody could look at it again"
        if seen.role != "customer" and not (seen.role == "giant" and self.selling and self.selling.big):
            return f"a second look: no customer, but {seen.role}"
        if not seen.served:
            return "a second look: the seller does not work there"
        if not seen.happened:
            return "a second look: it did not happen"
        if seen.earlier:
            return f"public since {seen.earlier}"
        if seen.need not in _WORTH:
            return f"a second look: the need is {seen.need} ({seen.next})"
        if story.website and (seen.site == "other" or (seen.site == "open" and not story.linked and not story.about)):
            return f"a second look: {story.website} is not surely its website"
        known = numbers_in(
            f"{question.page_text(story, 9_000)} {story.page.title} {story.page.text} {story.about} {story.day}"
        )
        if len(seen.why) < 20 or any(number not in known for number in numbers_in(seen.why)):
            return "its reason has a number that stands nowhere"
        if question.names_person(seen.why, story.people, story.company):
            return "its reason names a person"
        return ""

    def _event(self, story: Story) -> tuple[Event, tuple[str, ...]]:
        passage = Passage(story.page.url, story.page.title, story.page.text, story.page.day or self.since, WEB)
        return Event(story.kind, story.what, "", [passage]), (question.short(story.company),)

    def _prove_day(self, story: Story) -> None:
        """The page has to be there, to speak of this company, and to give a day of these days. Where it is shut, another website that tells the same does as well."""
        if story.firm:
            return
        story.seen = self._others(story, self.shown)
        no = self._prove_with(story, [story.page, *story.seen])
        if self.search and no and not no.startswith("public since"):
            # Perhaps a page that nobody has shown us yet can be opened.
            story.around = self._search_around(story)
            story.seen = self._others(story, [one for one in story.around if one.day and one.day >= self.since])
            no = self._prove_with(story, story.seen)
        if no:
            story.no = no
            return
        assert story.told
        if story.first and story.first < self.since - timedelta(days=1):
            story.no = f"public since {story.first}"
        elif story.first and story.first > story.told.day:
            story.first = None
        story.witnesses = len([one for one in story.seen if registrable(one.url) != registrable(story.page.url)])

    def _others(self, story: Story, some: list[Found]) -> list[Found]:
        """What other websites tell of the same, each website once."""
        event, names = self._event(story)
        first: dict[str, Found] = {}
        for one in some:
            website = registrable(one.url)
            if website == registrable(story.page.url) or _is_no_proof(one.url):
                continue
            if names_company(one.title, story.company) and touches(event, one.title, one.text, names):
                first.setdefault(website, one)
        return list(first.values())

    def _prove_with(self, story: Story, some: list[Found]) -> str:
        """Takes the first of these pages that gives its day. Where all are shut, two websites that were given days near each other do: they are seldom both wrong.
        Says why there is none."""
        why, shut, some = "", list[Found](), some[:MOST_PAGES]
        for one in some:
            self._open(one.url)
        ends = time.monotonic() + 5.0
        for one in some:
            told, no = self._behind(one, story.company, ends)
            if told:
                story.page, story.told = one, told
                return ""
            if no.startswith("public since"):
                return no
            why = why or no
            if no == SHUT and one.day and self.since <= one.day <= self.until:
                shut.append(one)
        for one in shut:
            if any(
                other is not one and other.day and one.day and abs((other.day - one.day).days) <= 3 for other in shut
            ):
                title, text = question.plain_marks(one.title), question.plain_marks(one.text)
                story.page, story.told = one, Passage(one.url, title, text, one.day or self.since, WEB, firm=False)
                return ""
        return why or "no page that can be opened gives its day"

    def _behind(self, one: Found, company: str, ends: float) -> tuple[Passage | None, str]:
        """What the page says when it proves something, or why it does not."""
        page = self._wait(self._open(one.url), ends - time.monotonic(), Page(one.url, reason="too slow"))
        if not page.text or pages.asks_for_a_human(page.text):
            if self._bears_its_day(one):
                text = question.plain_marks(one.text)
                return Passage(
                    one.url, question.plain_marks(one.title), text, one.day or self.since, WEB, firm=False
                ), ""
            return None, SHUT
        told = of_article(page.text, page.url, WEB, (question.short(company),), far=True)
        if not told:
            return None, "its page gives no day, or is no article about it"
        if is_paid_for(page.text):
            return None, "somebody paid for this article"
        if told.day < self.since:
            return None, f"public since {told.day}"
        if told.day > self.until:
            return None, "its page has a day to come"
        if one.day and abs((told.day - one.day).days) > 3 and told.day >= self.until - timedelta(days=2):
            return None, "its page has a new day whenever it is asked"
        return told, ""

    def _bears_its_day(self, one: Found) -> bool:
        """A page that we may not open. The day that the search gives is often wrong, so it counts only where the address or the text of the page names it too."""
        if not one.day:
            return False
        if its := _day_in(one.url):
            return self.since <= its <= self.until
        spoken = named(f"{one.title} {one.text}")
        return bool(spoken) and min(spoken) >= self.since and any(abs((day - one.day).days) <= 3 for day in spoken)

    def _look_around(self, story: Story) -> str:
        """One search for the company and its event, also in the time before. It shows whether the very same was told before these days: many websites print an old
        story again under a new day, and nothing on the page shows it. And it shows the company's website, where the story did not."""
        if not self.search:
            return "" if story.website else "its website was not found"
        event, names = self._event(story)
        found = story.around or self._search_around(story)
        if not found:
            return "nobody could look whether it was told before"
        if not story.website and not self._website_among(story, found):
            return "its website was not found"
        older = [
            one
            for one in found
            if self._is_older(one) and names_company(one.title, story.company) and not _JOBS.search(one.url)
        ][:8]
        if not story.firm and older:
            numbers = numbers_in(story.what)
            alike = (same(self.model, [event], older, names) or [[]])[0]
            for at, one in enumerate(older):
                text = f"{one.title} {one.text}"
                in_title = _marks(event.what, names).keys() & {word[:6] for word in fold(one.title).split()}
                tells = also_tells(event, one.title, one.text, names) or (
                    at in alike and in_title and (not numbers or numbers & numbers_in(text))
                )
                if tells and self._is_old_indeed(one, story.company):
                    return f"told before: {one.url}"
        return ""

    def _search_around(self, story: Story) -> list[Found]:
        assert self.search
        words = f"{question.short(story.company)} {story.what.removeprefix(story.company)}"
        return web.fresh(self.search, words, self.since - timedelta(days=BEFORE_DAYS), self.until, MOST_FOUND)

    def _is_older(self, one: Found) -> bool:
        """Did it surely come out before these days? The day of the search alone is not enough where its words or its address name one of these days."""
        ends = self.since - timedelta(days=2)
        its, spoken = _day_in(one.url), named(f"{one.title} {one.text}")
        if (its and its >= ends) or any(ends <= day <= self.until for day in spoken):
            return False
        return bool((its and its < ends) or (spoken and max(spoken) < ends) or (one.day and one.day < ends))

    def _is_old_indeed(self, one: Found, company: str) -> bool:
        """The page itself has the last word, for the day that a search gives is often wrong. One that is shut is believed to be old."""
        page = self._wait(self._open(one.url), 3.0, Page(one.url, reason="too slow"))
        told = of_article(page.text, page.url, WEB, (question.short(company),), far=True) if page.text else None
        return not told or told.day < self.since

    # Its website.

    def _find_website(self, story: Story) -> None:
        """The company's own website: linked by the story, or by its name; and in any case opened and compared."""
        known = [story.told_site] if re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+", story.told_site) else []
        guessed = [(one, False) for one in [*known, *_guesses(story)] if not web.is_silent(one)]
        some = list(dict.fromkeys([*self._linked(story)[:MOST_TRIED], *guessed]))
        opening = [self._start(self._proved, story, website, linked) for website, linked in some]
        ends = time.monotonic() + 4.0
        for (_, linked), proving in zip(some, opening, strict=True):
            if its := self._wait(proving, ends - time.monotonic(), None):
                story.website, story.about, story.linked = its[0], its[1], linked
                return
        if self.search:
            words = f"{question.short(story.company)} {story.trade} {story.place} official website"
            self._website_among(story, self.search.find(words, "", 10))

    def _website_among(self, story: Story, found: list[Found]) -> bool:
        """Its website among the results of a search, by the address and by what stands there."""
        tried: dict[str, Found] = {}
        telling: set[str] = set()
        event, names = self._event(story)
        for one in found:
            website = registrable(one.url)
            if web.is_silent(website):
                continue
            is_front = len(urlsplit(one.url).path) < 2 and names_company(one.title, story.company)
            if (is_front or self._may_be(story, website)) and names_company(f"{one.title} {one.text}", story.company):
                tried.setdefault(website, one)
                if touches(event, one.title, one.text, names):
                    telling.add(website)
        for website, one in sorted(tried.items(), key=lambda it: it[0] not in telling)[:MOST_TRIED]:
            sounds = self._may_be(story, website)
            its = self._proved(story, website, sounds and website in telling)
            if its or (sounds and website in telling):
                story.website = its[0] if its else website
                story.about = its[1] if its else question.plain_marks(one.text)[:600]
                return True
        return False

    def _linked(self, story: Story) -> list[tuple[str, bool]]:
        """Websites that the story links and that sound like the company, the page itself first where the company tells it."""
        found = [(registrable(story.page.url), True)] if self._may_be(story, registrable(story.page.url)) else []
        links: list[tuple[str, str]] = []
        for one in [story.page, *story.seen[:3]]:
            links += re.findall(r"\[([^\[\]]{0,120})\]\((https?://[^()\s]{4,300})\)", one.text)
            page = self._wait(self.opening[one.url], 0.05, Page("")) if one.url in self.opening else Page("")
            if page.text:
                links += [(words, urljoin(page.url, href)) for words, href, _ in read(page.text).links[:1_500]]
        for words, link in links:
            website = registrable(link)
            if "." not in website or web.is_silent(website):
                continue
            by_words = names_company(words, story.company) and len(words) < len(story.company) + 12
            if self._may_be(story, website) or (by_words and len(urlsplit(link).path) < 2):
                found.append((website, True))
        return list(dict.fromkeys(found))

    @staticmethod
    def _may_be(story: Story, website: str) -> bool:
        """Does this address sound like the company: mineralystx.com for Mineralys Therapeutics?"""
        label, name = joined(website.partition(".")[0]), key(story.company)
        if not label or not name or web.is_silent(website):
            return False
        first = joined(fold(question.short(story.company)).partition(" ")[0])
        behind = label.removeprefix(first)
        return (
            label == name
            or (len(label) > 3 and name.startswith(label))
            or (len(name) > 3 and label.startswith(name) and _is_tail(label.removeprefix(name)))
            or bool(len(first) > 3 and label != behind and _is_tail(behind))
        )

    def _proved(self, story: Story, website: str, linked: bool) -> tuple[str, str] | None:
        """Its address and what it says of itself, when its front page names the company and is about the same trade or place. Where the story itself links it,
        the name is enough, and a website that lets no program in is believed by its address."""
        its = self._front_of(website)
        if not its.page.text:
            gone = its.page.reason in (NOBODY_THERE, "not found", "not a public address", "closed source")
            return (website, "") if linked and not gone and self._may_be(story, website) else None
        words, title = " ".join(its.sheet.lines)[:20_000], its.sheet.about.get("title", "")
        said = its.sheet.about.get("description", "")
        if not names_company(f"{title} {its.name} {words}", story.company) or _NOT_ITS_OWN.search(
            f"{title} {said} {words}"
        ):
            return None
        if not linked:
            there = {word[:6] for word in fold(f"{title} {said} {words}").split()}
            trade = {word[:6] for word in fold(story.trade).split() if len(word) > 3}
            told = {word[:6] for word in fold(f"{story.page.title} {question.page_text(story)}").split()}
            town = fold(story.place.partition(",")[0]).split()
            alike = len(trade & there) >= min(2, len(trade)) or len({word[:6] for word in its.words} & told) > 2
            if not alike and not (town and all(word[:6] in there for word in town)):
                return None
        return registrable(its.page.url), f"{title} | {said[:300]} | {words[:500]}"

    # Waiting.

    def _get(self, url: str) -> Page:
        with one_website():
            return self.reader.get(url)

    def _open(self, url: str) -> Future[Page]:
        if url not in self.opening:
            self.opening[url] = self._start(self._get, url)
        return self.opening[url]

    def _start(self, what: Callable[..., T], *given_to: Any) -> Future[T]:
        return self.pool.submit(what, *given_to)

    def _until(self, future: Future[T], second: float, instead: T) -> T:
        """What came until that second of the question."""
        return self._wait(future, self.began + second - time.monotonic(), instead)

    def _wait(self, future: Future[T], seconds: float, instead: T) -> T:
        """What came in time. What breaks on the way costs a company, never the answer."""
        try:
            return future.result(timeout=max(0.05, seconds))
        except TimeoutError:
            return instead
        except KeyRefused:
            raise
        except Exception as error:
            _log.error("something broke on the way: %s", type(error).__name__)
            return instead


#: These let no program in, and robots.txt is obeyed: they can prove nothing, so whoever else tells it comes first.
_SHUT = re.compile(
    r"datacenterdynamics|businesswire|globenewswire|fiercebiotech|fiercepharma|medicaldevice-network|massdevice|rprealtyplus|"
    r"fintechfutures|contractpharma|tipranks|hrchiefmagazine|hrtoday|eleconomista|just-food|einnews"
)


def _is_no_proof(url: str) -> bool:
    """Websites that we do not read, and pages that only pass on to others."""
    return web.is_silent(web.host(url)) or registrable(url) in (
        "bing.com",
        "google.com",
        "duckduckgo.com",
        "yandex.com",
    )


#: Adverts for jobs have no day, and they praise what has just happened.
_JOBS = re.compile(r"/(?:jobs?|careers?|vacanc\w+|positions?)/|greenhouse|lever\.co|ashbyhq", re.I)


#: So speak the websites of others about it.
_NOT_ITS_OWN = re.compile(r"\bunofficial\b|\bnot (?:affiliated|associated) with\b|\bdomain (?:is )?for sale\b", re.I)


def _is_tail(letters: str) -> bool:
    """May this stand behind the name in its address? "tx" and "health" may, "menusprice" may not."""
    return len(letters) < 5 or bool(_BEHIND.fullmatch(letters))


def _guesses(story: Story) -> list[str]:
    """Where its website would be by its name alone: acme.com, and emerald.ai for Emerald AI."""
    name, words = key(story.company), fold(question.short(story.company)).split()
    if len(name) < 4 or not name.isascii():
        return []
    found = [f"{name}.{ending}" for ending in _ENDINGS.get(story.land, ("com",))]
    if len(words) > 1 and words[-1] in ("ai", "bio", "io", "health", "energy", "studio", "tech"):
        found.insert(0, f"{''.join(words[:-1])}.{words[-1]}")
    return found


def _day_in(url: str) -> date | None:
    """The day that stands in an address: /2026/12/21/ or -2026-12-21-."""
    found = re.search(r"(?<!\d)(20\d\d)[/-]?(0[1-9]|1[0-2])[/-]?([0-2]\d|3[01])(?!\d)", urlsplit(url).path)
    try:
        return date(int(found[1]), int(found[2]), int(found[3])) if found else None
    except ValueError:
        return None
