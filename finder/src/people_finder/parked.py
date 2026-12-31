"""Does a website say whose it is? One that is parked, for sale, empty or broken says nothing, and a company of the same name proves nothing either.

    nothing_there(website, page, sheet)     # PARKED, or "" when somebody may be there
    broken(website, page, get)              # BROKEN, or ""

In doubt somebody is there: a website that lets no program in, is too slow or builds its pages by a script has an owner, we only cannot see them."""

from __future__ import annotations

import re
from collections.abc import Callable
from urllib.parse import urlsplit

from whorunsit import pages
from whorunsit.lines import Sheet
from whorunsit.removed import registrable
from whorunsit.web import Page
from whorunsit.words import fold

PARKED = "the website is empty or parked"
BROKEN = "the website is broken, there is no page at its address"

#: What stands on an address that its company has given up, and on one where nothing stands yet. Both are held against folded text.
FOR_SALE = re.compile(
    r"\b(?:this|the|your) domain (?:name )?(?:is |may be |might be )?(?:for sale|parked)|\bdomain (?:name )?(?:is |may be )?for sale|buy this domain|domain parking|hugedomains|sedo domain|(?<![\w.@-])dan\.com|afternic|"
    r"diese domain steht|domena (?:jest )?na sprzedaz|\b(?:ce (?:nom de )?domaine|nom de domaine) (?:est )?a vendre|(?:este|questo) dominio (?:esta |e )?(?:en|in) vend",
    re.I,
)
EMPTY = re.compile(
    r"domain (?:name )?(?:is )?(?:available|has expired)|(?:this|the) (?:web)?site is (?:for sale|not published|currently unavailable)|account (?:has been )?suspended|"
    r"(?:website|site|page) is (?:coming soon|under (?:construction|maintenance))|under maintenance|(?:web)?site (?:has )?expired|default (?:web )?page|welcome to nginx|"
    r"apache2? (?:ubuntu|debian|http server)|index of /|this site can.t be reached|diese domain ist|domena jest|strona w budowie",
    re.I,
)
_NOT_NOW = re.compile(r"maintenance|unavailable")  # whoever says this is there, only not today
_SOON = re.compile(r"soon|construction|w budowie")  # and this may be a company that already says who it is:
_SIGNED = re.compile(r"\S@\S|©|\d[\d /().-]{5,}\d")
#: Sellers of addresses: a website that leads on to one of them, or whose bare page is built by one, is parked.
_SELLERS = (
    r"(?:hugedomains|dan|afternic|sedo|sedoparking|parkingcrew|bodis|parklogic|undeveloped|domainmarket)\.(?:com|net)"
)
_SELLER = re.compile(rf"(?:^|\.)(?:{_SELLERS}|forsale\.godaddy\.com|atom\.com)$", re.I)
_BUILT_BY_ONE = re.compile(
    rf"[/.\"']{_SELLERS}\b|forsale\.godaddy\.com|parking-lander|/cgi-sys/(?:default|suspended)|data-adblockkey|\bwindow\.park\s*="
    r"|\blocation(?:\.href)?\s*=\s*[\"']/lander\b|\blocation\.(?:replace|assign)\(\s*[\"']/lander\b",
    re.I,
)
#: A page without a word that holds one of these shows something to people, or would with a script.
_SHOWS = re.compile(r"<(?:script|img|picture|svg|i?frame|object|embed|video|canvas|a|form|link|meta[^>]+refresh)\b|url\(", re.I)  # fmt: skip


def nothing_there(website: str, page: Page, sheet: Sheet) -> str:
    """By its front page alone."""
    if registrable(page.url) != registrable(website) and _SELLER.search(urlsplit(page.url).hostname or ""):
        return PARKED
    if not page.text:
        return PARKED if page.note == "it is empty" else ""
    if pages.asks_for_a_human(page.text):
        return ""
    title, text = fold(sheet.about.get("title", "")), fold(" ".join(sheet.lines))
    if len(text) < 1_500:
        if FOR_SALE.search(f"{title} {text}"):
            return PARKED
        says = EMPTY.search(f"{title} {text}")
        if (
            says
            and not _NOT_NOW.search(says[0])
            and not (_SOON.search(says[0]) and _SIGNED.search(" ".join(sheet.lines)))
        ):
            return PARKED
    words = text.replace(f"www.{website}", "").replace(website, "").strip()
    if len(words) < 400 and _BUILT_BY_ONE.search(page.text[:200_000]):
        return PARKED
    about = sheet.about.get("description", "") or sheet.about.get("og:site_name", "")
    return "" if words or about or _SHOWS.search(page.text) else PARKED


def broken(website: str, page: Page, get: Callable[[str], Page]) -> str:
    """The server itself says that there is no such page, or nobody has this name; with www. and without."""
    if page.reason not in ("not found", "no such site"):
        return ""
    hosts = [website, f"www.{website}"] if registrable(website) == website else [website]
    said = [get(f"https://{host}/") for host in hosts]
    if all(one.reason == "no such site" for one in said):
        return BROKEN
    nothing = any(one.reason == "not found" for one in said)
    return BROKEN if nothing and all(_is_no_page(one) for one in said) else ""


def _is_no_page(page: Page) -> bool:
    """Beside a 404 also no connection, or a server that fails (500). One that is busy (503) may be there again in an hour, or keeps programs out."""
    down = page.reason == "cannot connect" and page.status in (0, 500)
    return down or page.reason in ("not found", "no such site")
