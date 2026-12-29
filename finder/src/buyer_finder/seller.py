"""What the seller's own website says: its front page and the few pages that tell most about what it sells and to whom."""

from __future__ import annotations

import re
from urllib.parse import urljoin, urlsplit

from whorunsit.lines import Sheet, read
from whorunsit.web import Page

from people_finder.question import fold
from signal_finder import own

FRONT_LETTERS, INNER_LETTERS = 3_200, 1_400
#: Words of addresses and links behind which stands what is sold and who buys it, the most telling first.
_TELLS = (
    "services service solutions what-we-do our-services leistungen prestations servicios servizi diensten",
    "industries sectors who-we-serve who-we-help markets branchen secteurs sectores practice-areas expertise specialties",
    "products product platform produkte produits productos features",
    "about about-us company ueber-uns a-propos",
    "customers clients case-studies our-work work portfolio",
)


def inner_pages(its: own.Its, most: int = 2) -> list[str]:
    """Of the first kinds that are there one page each."""
    found: dict[int, str] = {}
    for words, href, _ in its.sheet.links[:1_500]:
        try:
            link = urljoin(its.page.url, href).split("#")[0]
        except ValueError:
            continue
        path = urlsplit(link).path.strip("/").lower()
        if not path or path.count("/") > 2 or own.registrable(link) not in its.homes:
            continue
        slug, spoken = re.sub(r"\.\w{2,4}$", "", path.rsplit("/", 1)[-1]), "-".join(fold(words).split())
        for rank, kinds in enumerate(_TELLS):
            if slug in kinds.split() or spoken in kinds.split():
                if len(link) < len(found.get(rank, "x" * 999)):
                    found[rank] = link
                break
    return [found[rank] for rank in sorted(found)][:most]


def told(sheet: Sheet, letters: int) -> str:
    """The title, the description and the words of a page, each line once: menus say everything twice."""
    about = [sheet.about.get(name, "") for name in ("title", "description")]
    lines = dict.fromkeys(line for line in sheet.lines if len(line) > 2)
    return " | ".join(one for one in [*about, *lines] if one)[:letters]


def text_of(its: own.Its, others: list[Page]) -> str:
    """Everything the model is told of the seller."""
    parts = [f"From the front page: {told(its.sheet, FRONT_LETTERS)}"]
    whole = " ".join(its.sheet.lines)
    if len(whole) > FRONT_LETTERS + 700:
        parts.append(f"From its foot: {whole[-600:]}")  # where the address often is
    parts += [f"From {urlsplit(page.url).path}: {told(read(page.text), INNER_LETTERS)}" for page in others if page.text]
    return "\n\n".join(parts)
