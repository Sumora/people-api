"""The company's own website: what it is called, where its news, its feeds and its open jobs are, and what is new there."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from functools import cached_property
from urllib.parse import urljoin, urlsplit

from whorunsit.find import Site, _start
from whorunsit.lines import Sheet, read
from whorunsit.web import Page, registrable

from people_finder.parked import nothing_there
from people_finder.question import fold

from .days import given
from .passages import TELLS, _value, blocks, kind, things, words_only

#: How a page of news is called, the most telling first: what a company announces, what it has built, and what it writes about.
_NEWS = {
    100: "news newsroom press press-release press-releases pressroom media-centre media-center latest-news company-news announcements aktuelles aktuell neuigkeiten "
    "nachrichten presse pressemitteilungen actualites actualite actus communiques noticias novedades actualidad prensa sala-de-prensa novidades imprensa notizie novita "
    "comunicati comunicati-stampa nieuws actueel aktualnosci wiadomosci novinky aktuality novosti vijesti obavijesti novice hirek naujienos jaunumi uudised stiri noutati "
    "nyheder nyheter aktuelt pressmeddelanden uutiset ajankohtaista haberler duyurular nea berita новости новини",
    80: "changelog release-notes releases whats-new what-s-new product-updates updates",
    70: "blog blogs our-blog the-blog",
    40: "insights magazine magazin journal stories articles artikel articole media events evenementen veranstaltungen",
}
_SOUNDS = {word: worth for worth, words in _NEWS.items() for word in words.split()}
#: The last word of the address of a page that lists news, and is no article itself.
LISTS = frozenset(_SOUNDS)
_JOBS = set(
    [
        "careers",
        "career",
        "jobs",
        "job",
        "join-us",
        "join",
        "work-with-us",
        "work-at",
        "vacancies",
        "open-positions",
        "open-roles",
        "we-are-hiring",
        "hiring",
        "karriere",
        "stellenangebote",
        "stellen",
        "jobs-karriere",
        "offene-stellen",
        "carrieres",
        "carriere",
        "recrutement",
        "emploi",
        "nous-rejoindre",
        "rejoignez-nous",
        "empleo",
        "trabaja-con-nosotros",
        "trabalhe-conosco",
        "carreiras",
        "vagas",
        "lavora-con-noi",
        "carriera",
        "carriere",
        "vacatures",
        "werken-bij",
        "werken-bij-ons",
        "kariera",
        "praca",
        "oferty-pracy",
        "karijera",
        "zaposlenje",
        "posao",
        "karrier",
        "allas",
        "allasajanlatok",
        "karjera",
        "darbas",
        "cariere",
        "ledige-stillinger",
        "job-og-karriere",
        "lediga-jobb",
        "jobba-hos-oss",
        "karriar",
        "tyopaikat",
        "avoimet-tyopaikat",
        "rekry",
        "kariyer",
        "is-olanaklari",
        "вакансии",
        "кариери",
        "вакансії",
    ]
)
_LIST_OF_JOBS = re.compile(
    r"(?:see |view |our |all |browse |explore |find |search )*(?:all )?(?:open |current |available |job )?(?:positions|openings|roles|jobs|vacancies|opportunities|stellen|offres)".replace(
        " ", "[ -]"
    )
)
_NOT_NEWS = re.compile(
    r"/(?:tag|tags|category|categories|kategorie|categoria|author|autor|page|search|login|cart|product|products|shop|legal|privacy|terms)/",
    re.I,
)
#: Where the tools behind many websites keep their feed.
_FEEDS = (
    ("/wp-content/", "/feed/"),
    ('content="ghost', "/rss/"),
    ("static.wixstatic.com", "/blog-feed.xml"),
    ("drupal-settings-json", "/rss.xml"),
)
_LAWS = r"\b(?:gmbh(?: & co\.? kg)?|ag|kg|ug|e\.?k|ltd|limited|llc|inc|corp|corporation|plc|s\.?a\.?s?|s\.?r\.?l|s\.?l\.?u?|b\.?v|n\.?v|a/s|aps|ab|oy|as|d\.?o\.?o|s\.?r\.?o|sp\.? z o\.?o|spol|zrt|kft|uab|pty|pvt|private|co)\b\.?"
_COMMON = frozenset(
    [
        "about",
        "after",
        "again",
        "also",
        "another",
        "before",
        "being",
        "better",
        "between",
        "business",
        "businesses",
        "company",
        "companies",
        "contact",
        "customer",
        "customers",
        "discover",
        "every",
        "everything",
        "experience",
        "find",
        "first",
        "from",
        "great",
        "have",
        "help",
        "here",
        "home",
        "into",
        "join",
        "learn",
        "leading",
        "login",
        "made",
        "make",
        "makes",
        "making",
        "more",
        "most",
        "need",
        "never",
        "news",
        "online",
        "only",
        "other",
        "over",
        "people",
        "platform",
        "products",
        "professional",
        "quality",
        "read",
        "service",
        "services",
        "simple",
        "simply",
        "solution",
        "solutions",
        "start",
        "started",
        "team",
        "that",
        "their",
        "them",
        "these",
        "they",
        "this",
        "through",
        "today",
        "trusted",
        "under",
        "what",
        "when",
        "where",
        "which",
        "while",
        "will",
        "with",
        "within",
        "world",
        "your",
        "years",
        "welcome",
        "website",
        "cookies",
        "policy",
        "privacy",
        "with",
        "fuer",
        "eine",
        "einer",
        "unsere",
        "ihre",
        "sind",
        "werden",
        "nous",
        "vous",
        "votre",
        "notre",
        "pour",
        "dans",
        "avec",
        "sont",
        "como",
        "para",
        "nuestro",
        "nuestra",
    ]
)


@dataclass(frozen=True)
class Its:
    """What its own front page says of a company."""

    website: str
    page: Page
    sheet: Sheet
    name: str

    @cached_property
    def homes(self) -> set[str]:
        return {self.website, registrable(self.website), registrable(self.page.url)}

    @cached_property
    def names(self) -> tuple[str, ...]:
        """How others may write it."""
        label = self.website.partition(".")[0]
        short = re.sub(r"\s+", " ", re.sub(_LAWS, " ", self.name, flags=re.I)).strip(" ,.-")
        return tuple(
            dict.fromkeys(name for name in (short, self.name, label if len(label) > 4 else "") if len(name) > 1)
        )

    @cached_property
    def about(self) -> str:
        said = self.sheet.about.get("description", "") or self.sheet.about.get("og:description", "")
        return f"{self.sheet.about.get('title', '')} | {said[:300]} | {' '.join(self.sheet.lines)[:300]}"

    @cached_property
    def words(self) -> frozenset[str]:
        """What it is about, in single words that stand on its front page twice or in its description."""
        text = fold(" ".join(self.sheet.lines[:400]))
        said = fold(f"{self.sheet.about.get('title', '')} {self.sheet.about.get('description', '')}")
        many = [
            word
            for word in dict.fromkeys(f"{said} {text}".split())
            if len(word) > 4 and word not in _COMMON and not word.isdigit()
        ]
        own = set(fold(" ".join(self.names)).split())
        return frozenset(
            [word for word in many if word not in own and (word in said.split() or text.count(word) > 1)][:60]
        )

    @cached_property
    def towns(self) -> tuple[str, ...]:
        """Where it says it is, by its structured data."""
        found = [
            str(thing["addressLocality"])
            for thing in things(self.sheet)
            if isinstance(thing.get("addressLocality"), str)
        ]
        return tuple(dict.fromkeys(town.strip() for town in found if 2 < len(town) < 40))


def front(website: str, reader: object) -> Its:
    page = Site(_start(website), reader).front  # type: ignore[arg-type]
    sheet = read(page.text) if page.text else Sheet()
    if empty := nothing_there(website, page, sheet):
        page, sheet = Page(page.url, page.status, "", empty), Sheet()
    return Its(website, page, sheet, called(sheet, website))


def called(sheet: Sheet, website: str) -> str:
    """The name on its front page that sounds like its address; else what the page calls itself, when that is no slogan; else the address."""
    label = _bare(website.partition(".")[0])
    says = [
        str(thing.get("name") or "")
        for thing in things(sheet)
        if re.search(r"Organization|Corporation|LocalBusiness|Store|WebSite|Brand", kind(thing))
    ]
    site_name = sheet.about.get("og:site_name", "")
    whole = [*says, site_name, sheet.about.get("application-name", ""), sheet.about.get("title", "")]
    parts = [part for text in whole for part in re.split(r"\s[–—:·•-]\s|\s?[|•]\s?|:\s", text)]
    names = [" ".join(name.split()) for name in [*whole, *parts] if 1 < len(name.strip()) < 60]
    alike = [name for name in names if (bare := _bare(name)) and len(bare) > 1 and (bare in label or label in bare)]
    if alike:
        name = min(alike, key=lambda one: (abs(len(_bare(one)) - len(label)), len(one)))
        words = name.split()
        return next(
            (" ".join(words[:end]) for end in range(1, len(words)) if _bare("".join(words[:end])) == label), name
        )
    return (
        next((name for name in (site_name.strip(), *says) if 1 < len(name) < 50 and len(name.split()) < 5), "")
        or website.partition(".")[0].capitalize()
    )


def _bare(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", fold(text))


def _links(its_page: Page, sheet: Sheet, homes: set[str]) -> Iterable[tuple[str, str, str]]:
    """Words, address and path of every link to its own pages."""
    for words, href, _ in sheet.links[:2_000]:
        words = words_only(words)
        try:
            link = urljoin(its_page.url, href).split("#")[0]
            path = urlsplit(link).path
        except ValueError:
            continue
        if link.startswith("http") and registrable(link) in homes:
            yield words, link, path


def _slugs(words: str, path: str, link: str) -> tuple[str, str, str]:
    last = path.strip("/").rsplit("/", 1)[-1]
    return (
        re.sub(r"\.\w{2,4}$", "", last.lower()),
        re.sub(r"[^\w]+", "-", fold(words)).strip("-"),
        (urlsplit(link).hostname or "").partition(".")[0],
    )


def news_pages(page: Page, sheet: Sheet, homes: set[str], most: int = 3) -> list[str]:
    """The pages on which it tells what is new, the most telling first, and of each kind only one."""
    found: dict[str, int] = {}
    for words, link, path in _links(page, sheet, homes):
        if _NOT_NEWS.search(path + "/") or path.count("/") > 5:
            continue
        slug, said, sub = _slugs(words, path, link)
        worth = max(
            _SOUNDS.get(slug, 0),
            _SOUNDS.get(said, 0) - 5 if len(words) < 30 else 0,
            _SOUNDS.get(sub, 0) if len(path) < 2 else 0,
        )
        if worth > 0 and len(path) + len(sub) > 3:
            found[link.rstrip("/")] = max(found.get(link.rstrip("/"), 0), worth - path.count("/"))
    best: dict[int, str] = {}
    for link in sorted(found, key=lambda one: (-found[one], len(one))):
        best.setdefault(round(found[link], -1), link)
    return list(best.values())[:most]


def job_pages(page: Page, sheet: Sheet, homes: set[str]) -> list[str]:
    """Where its open jobs are; from there the list of them is often one page further."""
    found = []
    for words, link, path in _links(page, sheet, homes):
        slug, said, sub = _slugs(words, path, link)
        if (
            (slug in _JOBS or said in _JOBS or (sub in _JOBS and len(path) < 2) or _LIST_OF_JOBS.fullmatch(said))
            and path.count("/") <= 5
            and link.rstrip("/") != page.url.rstrip("/")
        ):
            found.append(link)
    return sorted(
        dict.fromkeys(found),
        key=lambda link: (not _LIST_OF_JOBS.search(_slugs("", urlsplit(link).path, link)[0]), len(link)),
    )[:2]


_ALTERNATE = re.compile(r"<link\b([^<>]{10,600})>", re.I)


def feeds(page: Page, homes: set[str], most: int = 2) -> list[str]:
    """The feeds a page says it has, without those of its comments, its shop and its other languages."""
    found: list[str] = []
    for tag in _ALTERNATE.findall(page.text[:600_000]):
        if "alternate" in _value(tag, "rel").lower() and re.search(r"(?:rss|atom)\+xml", _value(tag, "type"), re.I):
            link = urljoin(page.url, _value(tag, "href"))
            if not re.search(r"comment|oembed|/products?|collections/", link, re.I) and link.startswith("http"):
                found.append(link)
    return list(dict.fromkeys(found))[:most]


def usual_feed(page: Page) -> str:
    """Where the feed usually is with the tool this website was made with."""
    head = page.text[:400_000].lower()
    return next((urljoin(page.url, path) for mark, path in _FEEDS if mark in head), "")


# The site map: only a hint which pages to open. A day on which a page was changed is no news.


def of_map(text: str) -> list[tuple[str, date | None]]:
    found = []
    for block in [*blocks(text, "url"), *blocks(text, "sitemap")]:
        link = re.search(r"<loc>\s*(?:<!\[CDATA\[)?\s*(https?://[^<\s\]]{4,400})", block, re.I)
        when = re.search(r"<lastmod>\s*([^<\s]{8,40})", block, re.I)
        if link:
            found.append((link[1].replace("&amp;", "&"), given(when[1]) if when else None))
    return found


def changed(maps: list[tuple[str, date | None]], since: date, homes: set[str], most: int = 3) -> list[str]:
    """The newest pages of news in a site map. Where everything was changed on one day, a machine did it, and the map says nothing."""
    new = [
        (day, link)
        for link, day in maps
        if day
        and day >= since
        and registrable(link) in homes
        and TELLS.search(urlsplit(link).path)
        and len(urlsplit(link).path.strip("/").rsplit("/", 1)[-1]) > 12
    ]
    same_day = max((sum(1 for day, _ in new if day == one) for one in {day for day, _ in new}), default=0)
    if same_day > 12:
        return []
    return [link for _, link in sorted(new, reverse=True)][:most]
