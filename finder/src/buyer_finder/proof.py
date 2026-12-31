"""Whether a piece of news is true, new and about whom: everything that has to hold before it stands in the pool.

    1  one search for the company and its event, also in the time before: who tells it, and was it told before these days? Many websites print an old story
       again under a new day, and nothing on the page shows it
    2  the pages that tell it are opened, and have to give a day: the first one counts
    3  the company's own website is looked for and proved
    4  the model reads page and website, and says what the company does and what the event brings

It is "sure" when an official register or the company itself says so, or two websites that have nothing to do with each other agree on day and amount. One
newspaper alone is "likely". A page that only collects deals proves nothing by itself."""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import replace
from datetime import date, timedelta
from typing import Any, TypeVar
from urllib.parse import urljoin, urlsplit

from whorunsit import pages
from whorunsit.lines import read
from whorunsit.web import Page, one_website, registrable

from people_finder import site
from people_finder.model import Model
from people_finder.parked import PARKED
from people_finder.question import fold
from people_finder.search import KeyRefused, Search
from signal_finder import own, web
from signal_finder.days import named, said, window
from signal_finder.passages import WEB, Passage, is_paid_for, of_article
from signal_finder.question import Event as Told
from signal_finder.question import _marks, also_tells, joined, numbers_in, same, touches
from signal_finder.web import Found

from . import facts, trades
from .events import Event, Story
from .names import key, names_company, names_person, plain_marks, short

T = TypeVar("T")
_log = logging.getLogger("buyer_finder")

KEPT_DAYS = 30  # so old may an event be
BEFORE_DAYS = 400  # so far back we look whether it was told before
MOST_FOUND = 50  # results of one search: it costs the same as one with ten
MOST_AT_WORK = 200  # threads: nearly all of them wait for a page
MOST_OPENED = 5  # pages that tell the same story are opened
MOST_TRIED = 4  # websites that could be the company's own
NOBODY_THERE = "no such site"
_ENDINGS = {"GB": ("com", "co.uk"), "IN": ("com", "in"), "DE": ("com", "de"), "FR": ("com", "fr"), "NL": ("com", "nl"), "US": ("com",),
            "ES": ("com", "es"), "IT": ("com", "it"), "CA": ("com", "ca"), "AU": ("com", "com.au"), "SE": ("com", "se"), "CH": ("com", "ch"), "PL": ("com", "pl")}  # fmt: skip
#: What companies put behind their name in an address: mineralystx.com, acmehealth.com.
_BEHIND = re.compile(
    "labs|health|medical|pharma|therapeutics|group|tech|technologies|software|global|bank|energy|foods|robotics|security|online|studios|systems"
)
#: Here companies tell their own news in their own words.
_WIRES = re.compile(
    r"(?:^|\.)(?:prnewswire|businesswire|globenewswire|accesswire|newsfilecorp|prweb|newswire|cision|presseportal|pressebox|realwire|responsesource|einpresswire|openpr|prnewswire\.co|"
    r"acnnewswire|media-outreach|newsvoice|ots|aktiencheck|notified|mynewsdesk|ritzau|prtimes)\.",
    re.I,
)
#: Websites that only collect deals and starts, often by machine, and often old ones under a new day.
_THIN = re.compile(
    r"deals?\b|deal(?:room|flow|street|lite)|funding|fundrais|fundz|raise[ds]?\b|capital|venture|\bvc|investor|invest(?:ment|ing)|startup|start-up|unicorn|series[ab]\b|seedtable|founders?|"
    r"growthlist|seedlist|seedops|rounds\b|raising|raised|signals?\b|launch(?:es|archive|video)|directory|profiles|database|growjo|intellizence|mergr|mergers|parsers|tracxn|salestools|signalbase|leads?\b|daily-?brief|aggregat|newsletter|substack|beehiiv|medium\.com|blogspot|wordpress\.com|"
    r"linkedin|msn\.com|news\.google|yahoo|benzinga|stocktitan|streetinsider|marketbeat|marketscreener|investing\.com|gurufocus|tipranks|quiver|citybiz",
    re.I,
)


#: These sound like the ones above, but are newspapers with people who write.
_PAPERS = re.compile(
    r"(?:^|\.)(?:eu-startups|startupdaily|startupticker|startupbeat|capitalbrief|ventureburn|venturebeat|deutsche-startups|capital)\.",
    re.I,
)


class Desk:
    """One piece of work: pages, a model and a search with a bill of their own."""

    def __init__(self, model: Model, search: Search | None, frugal: bool = False) -> None:
        self.model, self.search, self.frugal = (
            model,
            search,
            frugal,
        )  # frugal: one search for each story, and no second one
        self.since, self.until = window(KEPT_DAYS)
        self.reader, self.pool = site.Memory(), ThreadPoolExecutor(MOST_AT_WORK)
        self.opening: dict[str, Future[Page]] = {}
        self.lock = threading.Lock()

    def close(self) -> None:
        self.pool.shutdown(wait=False, cancel_futures=True)

    # One story.

    def examine(self, story: Story) -> tuple[Event | None, str]:
        """What goes into the pool, or why it does not."""
        if registrable(story.site) == registrable(story.url) and not self.may_be(story.company, story.site):
            story = replace(story, site="")  # the newspaper's, not the company's
        around = [] if story.firm else self._around(story)
        if not story.firm and not around:
            return None, "nobody could look whether it was told before"
        telling = self._telling(story, around)
        if no := self._told_before(story, around):
            return None, no
        proof, no = self._proved_day(story, telling)
        if not proof:
            return None, no
        page = proof.told
        shown = f"{page.title}. {page.text[:1_900]} {page.before[:200]}" if page else f"{story.title}. {story.text}"
        others = "\n".join(
            f"- {said(one.day) if one.day else 'no day'} {web.host(one.url)}: {plain_marks(one.title)[:130]} | {plain_marks(one.text)[:170]}"
            for one in telling[:6]
            if one.url != proof.source
        )
        website, known, no = "", None, ""
        for website, about, linked in self._websites(story, proof, around):
            known = facts.check(self.model, story, shown, others, website, about, self.since, self.until)
            if not known:
                return None, "nobody could look at it again"
            is_its = known.said["site"]
            no = known.no or ("" if is_its == "same" or linked or proof.own else f"{website} is not surely its website")
            if is_its == "same" or (known.no and is_its != "other"):
                break
        if not known:
            down = self.search and self.search.trouble
            return None, "nobody could look for its website" if down else "its website was not found"
        if no:
            return None, no
        its = known.said
        title = page.title if page else story.title
        title = plain_marks(title)[:160]
        if not title or names_person(title, its["people"], story.company):
            title = web.host(proof.source)
        event = Event(
            f"{key(story.company)}:{its['kind']}",
            story.company,
            website,
            its["does"][:120],
            its["for_whom"][:90],
            its["industry"],
            its["size"],
            its["stage"],
            its["land"] or story.land,
            its["where"] or its["land"] or story.land,
            its["town"][:60],
            its["kind"],
            its["post"][:60] if its["kind"] == "leadership" else "",
            (story.what if story.firm else its["what"])[:320],
            its["plans"][:260],
            known.needs,
            its["done"][:140],
            proof.day.isoformat(),
            proof.source,
            title,
            "sure" if proof.sure else "likely",
            proof.pages,
        )
        return event, ""

    # Who tells it, and when?

    def _around(self, story: Story) -> list[Found]:
        """One search for the company and its event, also in the time before."""
        if not self.search:
            return []
        words = f"{short(story.company)} {story.what.removeprefix(story.company)}"
        return web.fresh(self.search, words, self.since - timedelta(days=BEFORE_DAYS), self.until, MOST_FOUND)

    @staticmethod
    def _event(story: Story) -> tuple[Told, tuple[str, ...]]:
        page = story.page
        return Told(story.kind, story.what, "", [Passage(page.url, page.title, page.text, page.day or date.today(), WEB)]), (short(story.company),)  # fmt: skip

    def _telling(self, story: Story, around: list[Found]) -> list[Found]:
        """The pages that tell the very same in these days, each website once, the most trustworthy first."""
        event, names = self._event(story)
        amounts = numbers_in(story.what)
        first = {registrable(story.url): story.page}
        for one in around:
            website = registrable(one.url)
            text = f"{one.title} {one.text}"
            if is_no_proof(one.url) or website in first or (one.day and one.day < self.since):
                continue
            if not names_company(text, story.company) or (amounts and not amounts & numbers_in(text)):
                continue
            if also_tells(event, one.title, one.text, names) or (
                names_company(one.title, story.company) and touches(event, one.title, one.text, names)
            ):
                first[website] = one
        return sorted(first.values(), key=lambda one: self._rank(story, one.url))

    def _rank(self, story: Story, url: str) -> int:
        """Its own website, a newspaper, a wire, whoever collects deals."""
        website = registrable(url)
        if self.may_be(story.company, website) or website == story.site:
            return 0
        if _PAPERS.search(website):
            return 1
        return 3 if _THIN.search(website) else 2 if _WIRES.search(website) else 1

    def _proved_day(self, story: Story, telling: list[Found]) -> tuple[Proof | None, str]:
        """Opens the pages. The first day that any of them gives is the day of the event, and it has to be one of these days."""
        if story.firm:
            page = story.page
            assert page.day
            told = Passage(story.url, story.title, story.text, page.day, WEB)
            return Proof(story.url, page.day, True, True, 1, told), ""
        telling = telling[:MOST_OPENED]
        for one in telling:
            self.open(one.url)
        ends = time.monotonic() + 9.0
        seen: list[tuple[int, Found, Passage]] = []
        why = "no page that can be opened gives its day"
        for one in telling:
            told, no = self._behind(one, story.company, ends)
            if no.startswith("public since"):
                return None, no
            if told and (not (its := numbers_in(story.what)) or its & numbers_in(f"{told.title} {told.text} {one.text}")):  # fmt: skip
                seen.append((self._rank(story, one.url), one, told))
            elif not told:
                why = no
        if not seen:
            return None, why
        day = min(told.day for _, _, told in seen)
        near = [it for it in seen if (it[2].day - day).days <= 5]
        opened = [it for it in near if it[2].firm] or near
        marks = _marks(self._event(story)[0].what, (short(story.company),)).keys()
        rank, best, told = min(opened, key=lambda it: (not marks & _stems(it[2].title), it[0]))
        owned = any(it[0] in (0, 2) for it in near)
        good = {registrable(it[1].url) for it in near if it[0] < 3}
        if not owned and not good:
            return None, "only pages that collect deals tell it"
        if not owned and len(near) < 2 and not told.firm:
            return None, "one page alone, and it cannot be opened"
        if not owned and len(near) < 2 and (_LISTS.search(best.url) or not names_company(told.title, story.company)):
            return None, "one page alone, and it is a list or about something else"
        return Proof(best.url, day, owned or len(near) > 1, rank == 0, len(near), told), ""

    def _behind(self, one: Found, company: str, ends: float) -> tuple[Passage | None, str]:
        """What the page says when it proves something, or why it does not."""
        page = self.wait(self.open(one.url), ends - time.monotonic(), Page(one.url, reason="too slow"))
        if not page.text or pages.asks_for_a_human(page.text):
            if self._bears_its_day(one):
                return Passage(one.url, plain_marks(one.title), plain_marks(one.text), one.day or self.since, WEB, firm=False), ""  # fmt: skip
            return None, "its page cannot be opened"
        told = of_article(page.text, page.url, WEB, (short(company),), far=True)
        if not told:
            return None, "its page gives no day, or is no article about it"
        if is_paid_for(page.text):
            return None, "somebody paid for this article"
        if told.day < self.since:
            return None, f"public since {told.day}"
        if told.day > self.until:
            return None, "its page has a day to come"
        if one.day and (told.day - one.day).days > 3 and told.day >= self.until - timedelta(days=2):
            return None, "its page has a new day whenever it is asked"
        return told, ""

    def _bears_its_day(self, one: Found) -> bool:
        """A page that we may not open. The day that the search gives is often wrong, so it counts only where the address or the text of the page names it too."""
        if not one.day or one.day < self.since:
            return False
        if its := day_in(one.url):
            return self.since <= its <= self.until
        spoken = named(f"{one.title} {one.text}")
        return bool(spoken) and min(spoken) >= self.since and any(abs((day - one.day).days) <= 3 for day in spoken)

    def _told_before(self, story: Story, around: list[Found]) -> str:
        """Was the very same public before these days? The newspaper of that time says so."""
        if story.firm:
            return ""
        event, names = self._event(story)
        numbers = numbers_in(story.what)
        older = [
            one
            for one in around
            if self._is_older(one)
            and not _JOBS.search(one.url)
            # "72 flats in Silcherstrasse" names its builder further down.
            and (
                names_company(one.title, story.company)
                or (numbers & numbers_in(one.title) and names_company(one.text, story.company))
            )
        ][:8]
        if not older:
            return ""
        post = trades.group(story.what) if story.kind == "leadership" else ""
        alike = (same(self.model, [event], older, names) or [[]])[0]
        for at, one in enumerate(older):
            text = f"{one.title} {one.text}"
            # The round before had another amount, and the leader named in spring has another post.
            if (numbers and not numbers & numbers_in(text)) or (post and trades.group(one.title) != post):
                continue
            in_title = _marks(event.what, names).keys() & _stems(one.title)
            tells = also_tells(event, one.title, one.text, names) or (at in alike and in_title)
            if tells and self._is_old_indeed(one, story.company):
                return "told before"  # not where: an address can contain the name of a person
        return ""

    def _is_older(self, one: Found) -> bool:
        """Did it surely come out before these days? The day of the search alone is not enough where its words or its address name one of these days."""
        ends = self.since - timedelta(days=2)
        its, spoken = day_in(one.url), named(f"{one.title} {one.text}")
        if (its and its >= ends) or any(ends <= day <= self.until for day in spoken):
            return False
        return bool((its and its < ends) or (spoken and max(spoken) < ends) or (one.day and one.day < ends))

    def _is_old_indeed(self, one: Found, company: str) -> bool:
        """The page itself has the last word, for the day that a search gives is often wrong. One that is shut is believed to be old."""
        page = self.wait(self.open(one.url), 5.0, Page(one.url, reason="too slow"))
        told = of_article(page.text, page.url, WEB, (short(company),), far=True) if page.text else None
        return not told or told.day < self.since

    # Its website.

    def _websites(self, story: Story, proof: Proof, around: list[Found]) -> Iterator[tuple[str, str, bool]]:
        """The company's own website, what it says of itself, and whether the news itself links it. An address that is exactly the name comes first when it
        proves itself, for the news can link somebody else with the same name. Then it can be a namesake too, so what the news links comes second."""
        text = f"{story.title} {story.text} {proof.told.text if proof.told else ''}"
        guessed = [
            (one, False) for one in dict.fromkeys([story.site, *_guesses(story)]) if one and not web.is_silent(one)
        ]

        def by_name(it: tuple[str, bool]) -> bool:
            return not _is_the_name(it[0], story.company)

        links = sorted(self._linked(story, proof), key=by_name)[:MOST_TRIED]
        some = sorted(dict.fromkeys([*links, *guessed]), key=by_name)
        opening = [self.start(self._proved, story, website, linked, text) for website, linked in some]
        ends = time.monotonic() + 9.0
        found, last = 0, None
        for (website, linked), proving in zip(some, opening, strict=True):
            if its := self.wait(proving, ends - time.monotonic(), None):
                by_its_name = _is_the_name(website, story.company)
                if by_its_name and not linked and not names_company(its[1].rpartition(" | ")[0], story.company):
                    last = last or its  # an address for sale has the name too, but no headline that says it
                    continue
                yield *its, linked
                found += 1
                if found == 2 or not by_its_name:
                    return
        if last and not found:
            yield *last, False
        if last or found:
            return
        if its := self._website_among(story, around, text):
            yield *its, False
            return
        if self.search and not self.frugal:
            words = f"{short(story.company)} {story.what.removeprefix(story.company)[:60]} company official website"
            if its := self._website_among(story, [Found(*one, None) for one in self.search.find(words, "", 10)], text):
                yield *its, False

    def _website_among(self, story: Story, found: list[Found], text: str) -> tuple[str, str] | None:
        """Its website among the results of a search, by the address and by what stands there."""
        tried: dict[str, Found] = {}
        for one in found:
            website = registrable(one.url)
            if web.is_silent(website) or website in tried:
                continue
            is_front = len(urlsplit(one.url).path) < 2 and names_company(one.title, story.company)
            if (is_front or self.may_be(story.company, website)) and names_company(f"{one.title} {one.text}", story.company):  # fmt: skip
                tried[website] = one
        for website in list(tried)[:MOST_TRIED]:
            if its := self._proved(story, website, False, text, tried[website]):
                return its
        return None

    def _linked(self, story: Story, proof: Proof) -> list[tuple[str, bool]]:
        """Websites that the story links and that sound like the company, the page itself first where the company tells it."""
        found = [(registrable(proof.source), True)] if self.may_be(story.company, registrable(proof.source)) else []
        page = self.wait(self.opening[proof.source], 0.05, Page("")) if proof.source in self.opening else Page("")
        for words, href, _ in read(page.text).links[:1_500] if page.text else []:
            try:
                link = urljoin(page.url, href)
                website = registrable(link)
            except ValueError:
                continue
            if "." not in website or web.is_silent(website):
                continue
            by_words = names_company(words, story.company) and len(words) < len(story.company) + 12
            if self.may_be(story.company, website) or (by_words and len(urlsplit(link).path) < 2):
                found.append((website, True))
        return list(dict.fromkeys(found))

    @staticmethod
    def may_be(company: str, website: str) -> bool:
        """Does this address sound like the company: mineralystx.com for Mineralys Therapeutics?"""
        label, name = joined(website.partition(".")[0]), key(company)
        if not label or not name or web.is_silent(website):
            return False
        first = joined(fold(short(company)).partition(" ")[0])
        behind = label.removeprefix(first)
        return (
            label == name
            or (len(label) > 3 and name.startswith(label))
            or (len(name) > 3 and label.startswith(name) and _is_tail(label.removeprefix(name)))
            or bool(len(first) > 3 and label != behind and _is_tail(behind))
        )

    def _proved(
        self, story: Story, website: str, linked: bool, text: str, shown: Found | None = None
    ) -> tuple[str, str] | None:
        """Its address and what it says of itself, when its front page names the company and is about the same. Where the story itself links it, the name is
        enough, and a website that lets no program in is believed by its address, or by what a search shows of it."""
        its = self.front_of(website)
        if not its.page.text:
            gone = its.page.reason in (NOBODY_THERE, PARKED, "not found", "not a public address", "closed source")
            if gone or not self.may_be(story.company, website):
                return None
            if shown and self._is_about(f"{shown.title} {shown.text}", story, text):
                return website, plain_marks(f"{shown.title} | {shown.text}")[:900]
            return (website, "") if linked else None
        words, title = " ".join(its.sheet.lines)[:20_000], its.sheet.about.get("title", "")
        description = its.sheet.about.get("description", "")
        if not names_company(f"{title} {its.name} {words}", story.company) or _NOT_ITS_OWN.search(
            f"{title} {description} {words}"
        ):
            return None
        if not linked and not story.firm:
            # An address that is the very name needs less: the model still looks at both.
            named_so = _is_the_name(website, story.company) and len(words) > 200
            if not self._is_about(words if named_so or website == story.site else " ".join(its.words), story, text):
                return None
        return registrable(its.page.url), f"{title} | {description[:300]} | {words[:600]}"

    @staticmethod
    def _is_about(website: str, story: Story, text: str) -> bool:
        """Do both speak of the same trade?"""
        told, name = _stems(f"{text} {story.what}"), _stems(story.company)
        return len(({word[:6] for word in fold(website).split() if len(word) > 3} & told) - name) > 1

    def front_of(self, website: str) -> own.Its:
        with one_website():
            return own.front(website, self.reader)

    # Waiting.

    def _get(self, url: str) -> Page:
        with one_website():
            return self.reader.get(url)

    def open(self, url: str) -> Future[Page]:
        with self.lock:
            if url not in self.opening:
                self.opening[url] = self.start(self._get, url)
            return self.opening[url]

    def start(self, what: Callable[..., T], *given_to: Any) -> Future[T]:
        return self.pool.submit(what, *given_to)

    def wait(self, future: Future[T], seconds: float, instead: T) -> T:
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


class Proof:
    """The page that is shown for an event, and the first day on which anybody told it."""

    def __init__(self, source: str, day: date, sure: bool, own: bool, pages: int, told: Passage | None) -> None:
        self.source, self.day, self.sure, self.own, self.pages, self.told = source, day, sure, own, pages, told


def is_no_proof(url: str) -> bool:
    """Websites that we do not read, and pages that only pass on to others."""
    return (
        web.is_silent(web.host(url))
        or registrable(url) in ("bing.com", "google.com", "duckduckgo.com", "yandex.com")
        or bool(_FRONTS.fullmatch(urlsplit(url).path))
    )


#: The page with all news of a company, not the one with this.
_FRONTS = re.compile(
    r"(?:/[a-z]{2}(?:-[a-z]{2})?)?/?(?:press|news|newsroom|blog|media|press-releases|insights)?/?", re.I
)
#: Pages that gather headlines: what stands there has no day of its own.
_LISTS = re.compile(
    r"/(?:tags?|topics?|category|categories|search|archives?|authors?|feeds?|collections?|products?|page)/|[?&](?:s|q|tag)=",
    re.I,
)
#: Adverts for jobs have no day, and they praise what has just happened.
_JOBS = re.compile(r"/(?:jobs?|careers?|vacanc\w+|positions?)/|greenhouse|lever\.co|ashbyhq", re.I)
#: So speak the websites of others about it.
_NOT_ITS_OWN = re.compile(
    r"\bunofficial\b|\bnot (?:affiliated|associated) with\b|\bdomain (?:is )?for sale\b|\bbuy this domain\b|\bnamebright\b|\bparked (?:free|domain)\b"
    r"|\breserved domain\b|\blease-to-own\b|\bdomain registered with\b|\bdefault parallels plesk\b"
    r"|\b(?:web)?site (?:is )?(?:currently )?under construction\b|\bindex of /|\bwebsite (?:is )?coming soon\b",
    re.I,
)


def _stems(text: str) -> set[str]:
    return {word[:6] for word in fold(text).split()}


def _is_the_name(website: str, company: str) -> bool:
    return joined(website.partition(".")[0]) == key(company)


def _is_tail(letters: str) -> bool:
    """May this stand behind the name in its address? "tx" and "health" may, "menusprice" may not."""
    return len(letters) < 5 or bool(_BEHIND.fullmatch(letters))


def _guesses(story: Story) -> list[str]:
    """Where its website would be by its name alone: acme.com, and emerald.ai for Emerald AI."""
    name, words = key(story.company), fold(short(story.company)).split()
    if len(name) < 4 or not name.isascii():
        return []
    found = [f"{name}.{ending}" for ending in _ENDINGS.get(story.land, ("com",))]
    if len(words) > 1 and words[-1] in ("ai", "bio", "io", "health", "energy", "studio", "tech"):
        found.insert(0, f"{''.join(words[:-1])}.{words[-1]}")
    return found


def day_in(url: str) -> date | None:
    """The day that stands in an address: /2026/12/21/ or -2026-12-21-."""
    found = re.search(r"(?<!\d)(20\d\d)[/-]?(0[1-9]|1[0-2])[/-]?([0-2]\d|3[01])(?!\d)", urlsplit(url).path)
    try:
        return date(int(found[1]), int(found[2]), int(found[3])) if found else None
    except ValueError:
        return None
