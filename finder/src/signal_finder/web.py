"""What others say about the company in these days: one web search, Hacker News, GDELT, and the pages they point to, opened and read.

A search only says where to look. What counts is the page itself: its day, and that it speaks of this very company."""

from __future__ import annotations

import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import Any
from urllib.parse import quote, urlencode, urlsplit

from whorunsit.web import registrable

from people_finder import post
from people_finder.question import bare, fold, host
from people_finder.search import LETTERS, SERVICES, Search
from people_finder.site import SHUT

from .days import flat, given, named
from .own import Its
from .passages import HN, LATER_PAGE, Passage, is_recap
from .question import Known


@dataclass(frozen=True)
class Found:
    """A page a search points to."""

    url: str
    title: str
    text: str
    day: date | None = None  # as the search has it: a hint, not a proof


#: How each service is asked for nothing but what is new, and where it says when a page came out.
NEW: dict[str, tuple[Callable[[dict[str, Any], date, date], dict[str, Any]], str]] = {
    "linkup": (
        lambda body, since, until: {**body, "depth": "fast", "fromDate": f"{since}", "toDate": f"{until}"},
        "publishedAt",
    ),
    "exa": (
        lambda body, since, until: {
            **body,
            "startPublishedDate": f"{since}T00:00:00.000Z",
            "endPublishedDate": f"{until}T23:59:59.000Z",
        },
        "publishedDate",
    ),
    "tavily": (
        lambda body, since, until: {**body, "topic": "news", "start_date": f"{since}", "end_date": f"{until}"},
        "published_date",
    ),
    "keenable": (
        lambda body, since, until: {**body, "published_after": f"{since}", "published_before": f"{until}"},
        "published_at",
    ),
    "searxng": (lambda body, *_: body, "publishedDate"),
}


#: Websites that we would not open or believe anyway: a service that can leave them out has more room for others.
_LEFT_OUT = [
    "linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com", "tiktok.com", "reddit.com", "wikipedia.org", "g2.com", "capterra.com",
    "trustpilot.com", "glassdoor.com", "indeed.com", "crunchbase.com", "zoominfo.com", "pitchbook.com", "tripadvisor.com", "yelp.com", "pinterest.com", "scribd.com",
]  # fmt: skip
#: Where a service can be told more than the words: what we are after, and what it should leave out.
MORE: dict[str, Callable[[dict[str, Any], str], dict[str, Any]]] = {
    "keenable": lambda body, about: {
        **body,
        "exclude_domains": _LEFT_OUT,
        "snippet_max_length": 900,
        **({"objective": about[:1000]} if about else {}),
    },
    "linkup": lambda body, about: {**body, "excludeDomains": _LEFT_OUT},
}


def fresh(search: Search, words: str, since: date, until: date, most: int = 10, about: str = "") -> list[Found]:
    """The pages for these words that came out in these days; `about` says in a few sentences what we are after. Nothing raises: an empty list, and
    `search.trouble` says why."""

    def change(body: dict[str, Any]) -> dict[str, Any]:
        more = MORE.get(search.name)
        return NEW[search.name][0](more(body, about) if more else body, since, until)

    said = search.ask(words, "", most, change, seconds=12, turns=2)
    if not said:
        return []
    dated = NEW[search.name][1]
    days = {str(row.get("url")): given(row.get(dated)) for row in said.get("results") or [] if isinstance(row, dict)}
    found: dict[str, Found] = {}
    for url, title, text in SERVICES[search.name].rows(said):
        if isinstance(url, str) and url.startswith("http"):
            old = found.get(bare(url))
            text = " ".join(f"{old.text + ' ' if old else ''}{text or ''}".split())[:LETTERS]
            found[bare(url)] = Found(url, plain_title(str(title or "")), text, days.get(url))
    return list(found.values())


def plain_title(title: str) -> str:
    import html

    return " ".join(html.unescape(title).split())


#: Pages that copy what others know, or that nobody can check: no proof of an event.
_NO_NEWS = re.compile(
    r"(?:^|\.)(?:wikipedia|wikidata|tracxn|pitchbook|owler|cbinsights|glassdoor|indeed|kununu|ziprecruiter|builtin\w*|wellfound|dealroom|golden|similarweb|semrush|producthunt|"
    r"alternativeto|sourceforge|softwareadvice|getapp|yelp|tripadvisor|booking|pinterest|medium|quora|telegram|t\.me|vk|scribd|slideshare|issuu|amazon|ebay|github|npmjs|pypi|"
    r"tradingview|stocktwits|marketscreener|simplywall|leadiq|signalhire|lusha|theorg|rarejobs|jobgether|jooble|jobrapido|himalayas|weworkremotely|remoteok|remotive)\.",
    re.I,
)


_NOT_TOLD = re.compile(
    r"/(?:docs?|documentation|reference|api|support|help|legal|terms|privacy|pricing|careers?|jobs?|learn|login|tutorials?|guides?)(?:/|$)",
    re.I,
)
#: Titles that seldom tell an event.
_HARDLY = re.compile(
    r"\balternatives?\b|\bvs\b|\breview\b|\bpricing\b|\bhow to\b|\bbest\b|\btop \d+|\bguide\b|\bjobs?\b|\bcareers?\b|\bexplained\b|\bcompar\w+|\bshares? (?:price|rise|fall|jump|drop|sold)|\bstock\b|"
    r"\bprofile\b|\bpredictions?\b|\bsells [\d,]+ shares|\btemplates?\b|\btutorial\b|\bcoupons?\b|\bdiscount\b|\bcost\b|\bwhat is\b",
    re.I,
)


def worth_opening(
    found: list[Found], its: Its, names: tuple[str, ...], since: date, until: date, most: int
) -> list[Found]:
    """The best of them: named after the company, of these days as far as anybody knows, from one website only one, and of one story only two."""
    good: list[tuple[int, int, Found]] = []
    folded = [flat(name) for name in names]
    for at, one in enumerate(found):
        where = host(one.url)
        own = registrable(one.url) in its.homes
        if (
            is_silent(where)
            or one.url.lower().split("?")[0].endswith((".pdf", ".xml"))
            or len(urlsplit(one.url).path) < 2
        ):
            continue
        if (one.day and not since <= one.day <= until) or (own and _NOT_TOLD.search(urlsplit(one.url).path)):
            continue
        title, text = flat(one.title), flat(one.text)
        if (
            LATER_PAGE.search(one.url)
            or is_recap(one.title)
            or (not own and (_HARDLY.search(one.title) or is_catalogue(one.url, names)))
        ):
            continue
        in_title, in_text = any(name in title for name in folded), any(name in text for name in folded)
        if not own and not in_title and not in_text and its.website not in text:
            continue
        near = any(since <= day <= until for day in named(f"{one.title} {one.text}")) or bool(one.day)
        good.append(
            (
                4 * own + 3 * in_title + 2 * near + (its.website in text) + in_text,
                -at,
                one,
            )
        )
    best: dict[str, Found] = {}
    for _, _, one in sorted(good, key=lambda it: it[:2], reverse=True):
        own = registrable(one.url) in its.homes
        words = {word for word in fold(one.title).split() if len(word) > 3 or word.isdigit()}
        same = sum(
            len(words & {word for word in fold(other.title).split() if len(word) > 3 or word.isdigit()})
            >= max(3, len(words) * 0.6)
            for other in best.values()
        )
        if same < 2 and (not own or sum(registrable(it.url) in its.homes for it in best.values()) < 2):
            best.setdefault(one.url if own else registrable(one.url), one)
    return list(best.values())[:most]


def worth_reading(
    found: list[Found], its: Its, known: Known, names: tuple[str, ...], since: date, until: date, most: int
) -> list[Found]:
    """Those whose own words go before the model: they name the company, are no list and no shop, and came out in these days as far as anybody knows. Of one
    story only two, for a second website is a better proof than one, and a third tells nothing new."""
    good: list[tuple[int, int, Found]] = []
    for at, one in enumerate(found):
        own, path = registrable(one.url) in its.homes, urlsplit(one.url).path
        if is_silent(host(one.url)) or (one.day and not since <= one.day <= until) or LATER_PAGE.search(one.url):
            continue
        if is_recap(one.title) or (own and (_NOT_TOLD.search(path) or len(path) < 2)):
            continue
        if not own and (_HARDLY.search(one.title) or is_catalogue(path.rstrip("/").rsplit("/", 1)[-1], names)):
            continue
        in_title = names_it(one.title, names)
        if not own and not in_title and not names_it(one.text, names) and its.website not in one.text.lower():
            continue
        shown = own or is_theirs(its, known, names, Passage(one.url, one.title, one.text, since), one.text)
        if shown or not is_ordinary(names):
            good.append((3 * own + 2 * in_title + 2 * bool(shown), -at, one))
    best: list[tuple[set[str], Found]] = []
    for _, _, one in sorted(good, key=lambda it: it[:2], reverse=True):
        words = {word for word in fold(one.title).split() if len(word) > 3 or word.isdigit()}
        if sum(len(words & other) >= max(3, len(words) * 0.6) for other, _ in best) < 2:
            best.append((words, one))
    return [one for _, one in best[:most]]


def is_ordinary(names: tuple[str, ...]) -> bool:
    """Is its name so short that others are called the same? Then a page has to show with more than the name that it means this company."""
    return max((len(name) for name in names), default=0) < 9


def names_it(text: str, names: tuple[str, ...]) -> bool:
    """Does one of the names stand in this text, also where an address has written several words as one: "thewarehousegroup"?"""
    low = flat(text)
    return any(has(low, name) for name in names) or any(
        len(name) > 7 and " " not in name and flat(name) in re.sub(r"[\W_]", "", low) for name in names
    )


def around(text: str, names: tuple[str, ...], most: int) -> str:
    """So many letters of a text, from the sentence that names the company for the first time."""
    low = text.lower()
    first = min((at for name in names if (at := low.find(name.lower())) >= 0), default=0)
    begins = max(low.rfind(mark, 0, first) + 1 for mark in (". ", "! ", "? "))
    return text[max(begins, first - 300) if first > 200 else 0 :].strip()[:most]


def is_silent(website: str) -> bool:
    """A website that proves nothing to us, and is never opened."""
    return bool(SHUT.search(website) or _NO_NEWS.search(website))


def is_catalogue(url: str, names: tuple[str, ...]) -> bool:
    """An address such as /posthog/30693 or /companies/personio/diffs: a page kept for every company, and no article."""
    own = {re.sub(r"[^a-z0-9]", "", fold(name)) for name in names}
    return any(re.sub(r"[^a-z0-9]", "", part.lower()) in own for part in urlsplit(url).path.split("/") if part)


def is_theirs(its: Its, known: Known, names: tuple[str, ...], passage: Passage, page: str) -> str:
    """How we know that a page of others speaks of this very company: "sure" when it has its name, and links or names its website, or names its town; "likely" when
    it has its name and two words of its trade; "" when nothing shows it. For the unit of a group its land has to be there as well."""
    low, text = page.lower(), flat(passage.words)
    if (
        known.group
        and has(text, known.group)
        and any(has(text, one) for one in (known.town, *known.land.split()) if len(one) > 3)
    ):
        return "likely"
    if not any(has(text, name) for name in names):
        return ""
    if any(
        re.search(rf"(?<![\w-]){re.escape(home)}(?![\w-])", low)
        for home in ({its.website} if known.group else its.homes)
    ):
        return "sure"
    if any(has(text, town) for town in (*its.towns, known.town) if len(town) > 2):
        return "sure"
    there = {word[:6] for word in fold(passage.words).split()}
    trades = {word[:6] for word in fold(f"{known.trade} {known.local}").split() if len(word) > 3}
    of_its_page = len(there & {word[:6] for word in its.words})
    if known.full and not has(
        text, known.full
    ):  # an ordinary word, or one that others are called as well: that takes more
        return "likely" if trades and trades <= there and of_its_page >= 4 else ""
    if trades and len(there & trades) >= min(2, len(trades)):
        return "likely"
    return "likely" if of_its_page >= 3 else ""


def has(text: str, name: str) -> bool:
    """Does the name stand in this text as a word of its own? The text is flat already."""
    return bool(name) and bool(re.search(rf"(?<!\w){re.escape(flat(name))}(?!\w)", text))


# Hacker News.


def hacker_news(website: str, since: date) -> list[dict[str, Any]]:
    """The stories that link this website, by the search that Hacker News itself uses."""
    asked = {
        "query": website,
        "restrictSearchableAttributes": "url",
        "tags": "story",
        "numericFilters": f"created_at_i>{int(time.mktime(since.timetuple()))}",
        "hitsPerPage": 20,
    }
    try:
        said = post.ask(
            "Hacker News",
            f"https://hn.algolia.com/api/v1/search_by_date?{urlencode(asked)}",
            {},
            None,
            seconds=5,
            turns=1,
        )
    except post.Trouble:
        return []
    return [
        one
        for one in said.get("hits") or []
        if isinstance(one, dict) and registrable(str(one.get("url") or "")) == registrable(website)
    ]


def of_hacker_news(story: dict[str, Any]) -> Passage | None:
    """Only where the makers show something themselves: "Show HN", "Launch HN". For any other story its page counts, and that is read there."""
    title, day = str(story.get("title") or ""), given(story.get("created_at"))
    if not day or not re.match(r"(?:Show|Launch) HN\b", title):
        return None
    text = re.sub(r"<[^<>]{0,300}>", " ", str(story.get("story_text") or ""))
    return Passage(
        f"https://news.ycombinator.com/item?id={story.get('objectID')}",
        title,
        " ".join(text.split())[:1_500],
        day,
        HN,
        whole=True,
    )


# GDELT: free, and often out of breath. One question every five seconds from all of us together, and after a "no" a pause of ten minutes.

_GDELT = {"next": 0.0}
_LOCK = threading.Lock()


def gdelt(name: str, days: int, seconds: float = 3.5) -> list[Found]:
    with _LOCK:
        now = time.monotonic()
        if now < _GDELT["next"] or len(name) < 4:
            return []
        _GDELT["next"] = now + 5.5
    asked = {
        "query": f'"{name}"',
        "mode": "ArtList",
        "maxrecords": 30,
        "timespan": f"{days}d",
        "sort": "HybridRel",
        "format": "json",
    }
    try:
        said = post.ask(
            "GDELT",
            f"https://api.gdeltproject.org/api/v2/doc/doc?{urlencode(asked, quote_via=quote)}",
            {},
            None,
            seconds=seconds,
            turns=1,
        )
    except post.Trouble:
        with _LOCK:
            _GDELT["next"] = time.monotonic() + 600
        return []
    rows = [
        one
        for one in said.get("articles") or []
        if isinstance(one, dict) and str(one.get("url", "")).startswith("http")
    ]
    return [
        Found(
            str(one["url"]),
            str(one.get("title") or ""),
            "",
            given(re.sub(r"^(\d{4})(\d\d)(\d\d).*", r"\1-\2-\3", str(one.get("seendate") or ""))),
        )
        for one in rows
    ]
