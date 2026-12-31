"""The company's own website, and other public pages, read by the polite reader of whorunsit: it says who it is, asks robots.txt and takes a no for a no."""

from __future__ import annotations

import re
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import timedelta
from functools import cache
from sys import getsizeof
from typing import Any
from urllib.parse import urljoin

from whorunsit import evidence, pages, reading, registers, web
from whorunsit.find import Site, _start
from whorunsit.lines import Sheet, read
from whorunsit.removed import registrable
from whorunsit.web import Page, Reader, one_website

from .parked import BROKEN, broken, nothing_there
from .question import REGISTER, fold, host, names_website
from .search import Result

reading.AN_OLD_ARTICLE = timedelta(days=1_100)
# A server answers thousands of questions: what it remembers of robots.txt, and what it takes of one page, has to stay small.
web.HOSTS_KEPT, web.ROBOTS_BYTES, web.PAGE_BYTES = 300, 60_000, 1_500_000
# Each question has a reader of its own, and each reader read the list of trusted certificates anew: more work for the processor than many a page.
web._trusted = cache(web._trusted)
SHARED_SECONDS = 0.0  # so long a page that was read serves other questions too; the server switches it on
SHARED_BYTES = 60_000_000  # of memory for all such pages together
SHARED_WAIT = 3.0  # nobody waits longer than this for a page that another question is reading: it may be stuck
QUICK_PAGES = 3  # beside the front page, while the first search runs
MOST_PAGES = 13  # of one website
MOST_LETTERS = 6_500  # of it that go into one question
_ENOUGH = 40  # how promising a link has to sound (whorunsit.pages) before the site map is asked
_ORDER = ("team", "order", "about", "law", "contact", "person", "home")

#: Not opened: networks behind a log-in, sellers of the very same data, and sites whose terms forbid programs.
SHUT = re.compile(
    r"linkedin\.|facebook\.|instagram\.|youtube\.|tiktok\.|(?:^|\.)x\.com|twitter\.|google\.|g2\.com|capterra|trustpilot|shopify|hubspot|atlassian|"
    r"globenewswire|reddit\.|zoominfo|rocketreach|crunchbase|bloomberg|apollo\.io",
    re.I,
)
JOB = re.compile(
    r"\b(?:ceo|chief exec|owner|found(?:er|ed)|president|managing|manager|director|head|direkt|geschäftsf|inhaber|gérant|dirigeant|président|"
    r"amministrat|titolare|gerente|dueñ|propiet|administrador|sócio|dono|prezes|właśc|zarząd|jednatel|ügyvez|eigenaar|bestuurder|vd\b|styrelse|ejer|"
    r"indehaver|daglig leder|toimitusj|müdür|kurucu|sahibi|yönetim|директор|владел|основат|מנכ|מייסד|مدیر|مدير|代表|社長|대표)",
    re.I,
)


@dataclass(frozen=True)
class Front:
    """What a website calls itself: name, title, the first words of its front page and the last ones, which often hold the legal name and the town."""

    called: str = ""
    about: str = ""
    landed: str = ""
    empty: str = ""  # why it does not say whose website it is; then nothing else is in here


class _Shared:
    """Pages that were read a moment ago, for all questions. Whoever wants to know everything about a company asks two or three of them at once, and each
    read the same pages again and stood behind the others in the pause that every website gets."""

    def __init__(self) -> None:
        self._kept: dict[str, list[Any]] = {}  # address -> [its lock, the page, until when, how many bytes]
        self._bytes, self._lock = 0, threading.Lock()

    def get(self, url: str, read: Callable[[str], Page]) -> Page:
        with self._lock:
            mine = self._kept.setdefault(url, [threading.Lock(), None, 0.0, 0])
        if not mine[0].acquire(timeout=SHARED_WAIT):
            return read(url)
        try:
            if mine[1] is None or mine[2] < time.monotonic():
                page = read(url)
                # Why there is no page can be the matter of one question alone: its time was over. The next one tries for itself.
                self._keep(url, mine, page if page.text and getsizeof(page.text) <= SHARED_BYTES // 10 else None)
                return page
            return mine[1]
        finally:
            mine[0].release()

    def _keep(self, url: str, mine: list[Any], page: Page | None) -> None:
        with self._lock:
            if self._kept.get(url) is not mine:
                return  # made room for others while we were reading
            now, size = (
                time.monotonic(),
                getsizeof(page.text) if page else 0,
            )  # one emoji makes a page four times as big
            self._bytes += size - mine[3]
            mine[1:] = [page, now + SHARED_SECONDS, size]
            for other in list(self._kept):  # the oldest first
                its = self._kept[other]
                if its is mine or its[0].locked():
                    continue
                if its[2] >= now and self._bytes <= SHARED_BYTES:
                    break
                self._bytes -= its[3]
                del self._kept[other]
            self._kept[url] = self._kept.pop(url)

    def forget(self) -> None:
        """Somebody wants to look again. What is being read right now goes to those who wait for it, and is not kept."""
        with self._lock:
            self._kept.clear()
            self._bytes = 0


_SHARED = _Shared()
forget = _SHARED.forget


class Memory:
    """Nobody is asked for one page twice within a question."""

    def __init__(self) -> None:
        self._reader, self._kept, self._lock = Reader(), {}, threading.Lock()  # type: ignore[var-annotated]

    def get(self, url: str) -> Page:
        with self._lock:
            mine = self._kept.setdefault(url, [threading.Lock(), None])
        with mine[0]:
            if mine[1] is None:
                mine[1] = _SHARED.get(url, self._reader.get) if SHARED_SECONDS else self._reader.get(url)
            return mine[1]


def front(website: str, reader: Memory) -> Front:
    with one_website():
        page = Site(_start(website), reader).front
        sheet = read(page.text) if page.text else Sheet()
        empty = nothing_there(website, page, sheet) or broken(website, page, reader.get)
    if empty or not page.text:
        return Front(empty=empty)
    return _front(sheet, page.url)


def _front(sheet: Sheet, url: str) -> Front:
    title = sheet.about.get("title", "")
    return Front(sheet.about.get("og:site_name", "") or title[:80], _about(sheet), url)


def quick(website: str, reader: Memory, seconds: float, tell: Callable[[Front], None]) -> list[Result]:
    """The front page and the few pages that sound most like naming the boss, as far as the time goes. `tell` hears of the front page at once."""
    ends = time.monotonic() + seconds
    with one_website():
        site = Site(_start(website), reader)
        sheet = read(site.front.text) if site.front.text else Sheet()
        if empty := nothing_there(website, site.front, sheet):
            tell(Front(empty=empty))
            return []
        if not site.front.text:
            if site.front.reason == "not found":
                tell(Front(empty=BROKEN))  # should the look at its other address take too long
            tell(Front(empty=broken(website, site.front, reader.get)))
            return []
        tell(_front(sheet, site.front.url))
        tour, home = pages.Tour(site.front.url, sheet), registrable(site.front.url)
        sheets = [("home", site.front.url, sheet)]
        while len(sheets) <= QUICK_PAGES and time.monotonic() < ends:
            onward = tour.next(least=_ENOUGH)
            if onward is None:
                break
            page = site.get(onward[1])
            if page.text and registrable(page.url) == home and not pages.asks_for_a_human(page.text):
                sheets.append((onward[0], page.url, read(page.text)))
    found: list[Result] = []
    for kind, url, one in sheets:
        some = evidence.best(evidence.excerpts(url, kind, one), 1_500)
        text = "\n".join((f"{it.head}: " if it.head else "") + " | ".join(it.lines) for it in some)
        if text:
            found.append(Result(url, one.about.get("title", "")[:100], text))
    return found


def own_pages(website: str, reader: Memory) -> tuple[list[Result], str]:
    """The pages of the company's own website that may name whoever runs it, and what an official register says; and what the front page is about."""
    with one_website():
        site = Site(_start(website), reader)
        if not site.front.text:
            return [], ""
        book = _Long(site.front, site.get)
    by_page: dict[str, list[str]] = {}
    for one in evidence.best(book.found, MOST_LETTERS):
        by_page.setdefault(one.url, []).append(
            (f"{one.head}: " if one.head else "") + " | ".join(one.lines) + (f" (page of {one.day})" if one.day else "")
        )
    size = sum(len(text) for texts in by_page.values() for text in texts)
    for kind in _ORDER:  # where the lines say little, the page itself
        for its, url, sheet in book.sheets:
            if its == kind and size < MOST_LETTERS - 1_500:
                text = " ".join(line for line in sheet.lines if len(line) > 2)[: 600 if kind == "law" else 900]
                by_page.setdefault(url, []).append("From the page: " + text)
                size += len(text)
    found = [Result(url, "", "\n".join(texts)) for url, texts in by_page.items()]
    if some := registers.officers(site.website, book.called(), book.sheets):
        found.append(
            Result(
                some[0].url,
                f"{REGISTER}: {some[0].register}, {some[0].company}",
                "; ".join(f"{one.name}, {one.job}" for one in some[:8]),
            )
        )
    return found, _about(book.sheets[0][2]) if book.sheets else ""


def answers(urls: Sequence[str], reader: Memory) -> bool:
    """Is there still a page at one of these addresses? One that is shut or slow counts: somebody is there."""
    with one_website():
        return any(reader.get(url).reason not in ("not found", "no such site", "cannot connect") for url in urls)


def opened(
    results: Sequence[Result], company: str, website: str, reader: Memory, most: int = 2, tell: bool = False
) -> list[Result]:
    """The best pages a search points to, opened: of each only the lines around a word for a job; with `tell` also whether it names or links the website."""
    words = [word for word in fold(company).split() if len(word) > 2] or [website.partition(".")[0]]
    good = [
        one
        for one in results
        if not SHUT.search(host(one.url))
        and not one.url.lower().split("?")[0].endswith(".pdf")
        and any(word in fold(f"{one.title} {one.text} {one.url}") for word in words)
    ]
    found: list[Result] = []
    for one in good[:5]:
        if len(found) >= most:
            break
        with one_website():
            page = reader.get(one.url)
        if not page.text or pages.asks_for_a_human(page.text):
            continue
        sheet = read(page.text)
        lines, near = [line for line in sheet.lines if len(line) > 2], set[int]()
        for at, line in enumerate(lines):
            if JOB.search(line):
                near.update(range(max(0, at - 2), min(len(lines), at + 3)))
        if text := " | ".join(lines[at][:300] for at in sorted(near))[:1_500]:
            if tell and any(names_website(website, one) for one in [*lines, *(href for _, href, _ in sheet.links)]):
                text = f"This page names {website} | {text}"
            found.append(Result(one.url, one.title, text))
    return found


def _about(sheet: Sheet) -> str:
    text = " ".join(sheet.lines)
    said = sheet.about.get("description", "") or sheet.about.get("og:description", "")
    return f"{sheet.about.get('title', '')} | {said[:250]} | {text[:350]} ... {text[-350:] if len(text) > 700 else ''}"


class _Long(reading.Reading):
    """Reads on after the first name: that one is too often a founder of long ago, or the head of a part."""

    def _walk(self, tour: pages.Tour, get: Callable[[str], Page]) -> None:
        asked, strong = 1, 0
        while asked < MOST_PAGES:
            onward = tour.next(least=1)
            if (onward is None or onward[2] < _ENOUGH) and tour.map_needed():
                named = re.findall(
                    r"(?im)^[^\S\n]*sitemap:\s*(https?://\S+)", get(urljoin(self.front, "/robots.txt")).text
                )
                maps = [one for one in named if pages.join(one) and registrable(one) == self._home][:2] or [
                    urljoin(self.front, "/sitemap.xml")
                ]
                for one in [below for first in maps for below in tour.take_map(get(first).text)][:3]:
                    tour.take_map(get(one).text)
                if onward:
                    tour.back(onward)
                continue
            if onward is None or (strong >= 2 and onward[2] < 60):
                return
            kind, url, _ = onward
            page = get(url)
            asked += 1
            if not page.text or registrable(page.url) != self._home or pages.asks_for_a_human(page.text):
                continue
            sheet, before = read(page.text), len(self.found)
            if self._take(kind, page.url, page.text, sheet):
                tour.see(page.url, sheet, kind)
                strong += any(
                    one.weight >= 3 and one.kind in ("team", "order", "law", "about") for one in self.found[before:]
                )
