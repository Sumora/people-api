"""The few words in which events and sellers are put, so that code can bring them together without asking a model.

    INDUSTRIES   what a company does
    NEEDS        what an event makes a company get, and what a seller sells
    USUAL        what a company of this age usually gets after such an event, also where no page says so

Your trade is missing? Add a line to NEEDS, and where it fits to USUAL: a good first pull request."""

from __future__ import annotations

from collections.abc import Sequence

INDUSTRIES = (
    "software",
    "ai",
    "finance",
    "insurance",
    "health software",
    "biotech and pharma",
    "medical devices",
    "hospitals and care",
    "energy and climate",
    "manufacturing",
    "robotics and hardware",
    "electronics and chips",
    "cars and transport",
    "space and defence",
    "chemicals and materials",
    "construction and property",
    "food and drink",
    "restaurants and hotels",
    "travel and leisure",
    "fashion and beauty",
    "consumer goods",
    "retail and online shops",
    "logistics",
    "media and games",
    "marketing and design",
    "law and consulting",
    "staffing",
    "education",
    "security",
    "telecoms",
    "farming",
    "mining and oil",
    "public and charity",
    "other",
)

#: Trades that are often one and the same: whoever sells to makers of software sells to an AI firm too.
_FAMILIES = (
    {"software", "ai", "health software", "security", "media and games"},
    {"finance", "insurance"},
    {"biotech and pharma", "medical devices"},
    {"hospitals and care", "health software"},
    {"food and drink", "consumer goods"},
    {"consumer goods", "fashion and beauty", "retail and online shops"},
    {"manufacturing", "robotics and hardware", "electronics and chips", "cars and transport", "chemicals and materials", "space and defence"},
    {"restaurants and hotels", "travel and leisure"},
    {"law and consulting", "marketing and design", "staffing"},
)  # fmt: skip


def near(industry: str, wanted: Sequence[str]) -> int:
    """2 for one of the wanted trades, 1 for one beside them, else 0."""
    if industry in wanted:
        return 2
    return int(any(industry in some and some & set(wanted) for some in _FAMILIES))


#: The size by people, and the age by money and business.
SIZES = ("small", "middle", "large", "giant")
STAGES = ("start", "first rounds", "growing", "late rounds", "listed", "settled")

NEEDS = {
    "leaders": "heads of departments and executives found",
    "office staff": "people for sales, marketing, finance, support found",
    "tech staff": "developers and engineers found",
    "science staff": "scientists, doctors, nurses, people for trials and approvals found",
    "workers": "people for plants, warehouses, kitchens, shops, building sites found",
    "staff software": "software for hiring, staff files, pay, shifts",
    "staff abroad": "people employed and paid in another country",
    "training": "staff trained",
    "accounts": "books, tax, audit, a finance chief for hire",
    "insurance": "cover for the company, its board, its people, its goods",
    "banking": "accounts, cards, loans, spending under control",
    "law": "contracts, company law, deals",
    "patents": "patents and brand names protected",
    "compliance": "proof of security or quality: SOC 2, ISO, GDPR, HIPAA",
    "cyber security": "systems protected and tested",
    "press": "press work",
    "marketing": "campaigns, search, content, new customers found",
    "brand and website": "a name, a look, a website",
    "signs and stands": "signs, print, stands for fairs",
    "sales software": "software for sales and customer data",
    "customer service": "software or people that answer customers",
    "developer tools": "tools for whoever builds software: tests, releases, monitoring, analytics",
    "cloud and data": "hosting, data, models",
    "software built": "software or apps built by an outside team",
    "it support": "computers, networks and phones run",
    "office fit-out": "rooms designed, built and furnished",
    "office move": "offices, staff or machines moved",
    "cleaning and upkeep": "cleaning and care of buildings",
    "guards and doors": "buildings watched and locked",
    "food for staff": "meals and coffee at work",
    "construction": "plants, shops or offices planned and built",
    "machines": "production lines, conveyors, robots, packing machines",
    "parts and materials": "parts, raw materials, contract production",
    "tests and approvals": "products tested, inspected, certified",
    "packaging": "boxes, bottles, labels",
    "energy and waste": "power, waste, water, reports on the environment",
    "shipping": "parcels, freight, customs",
    "warehousing": "goods stored and sent out",
    "shop software": "online shops and what belongs to them",
    "payments": "money taken from customers",
    "clinical trials": "trials planned and run, clinics and patients found",
    "drug approval": "papers and advice for the authorities",
    "drug making": "medicines developed and made under contract",
    "laboratories": "instruments, lab rooms, lab services",
    "medical launch": "doctors told, prices agreed, a sales force for a new medicine or device",
    "translation": "texts, software and meetings in other languages",
    "consulting": "advice on strategy, purchases, joining two companies",
    "other": "none of these",
}

#: What people come by for: whoever sells it works where it has people.
ON_THE_SPOT = ("workers", "office fit-out", "office move", "cleaning and upkeep", "guards and doors", "food for staff", "construction", "signs and stands")  # fmt: skip

_MONEY = ("accounts", "insurance", "law", "press", "leaders", "brand and website", "banking")
_SOFTWARE = ("compliance", "developer tools", "cyber security", "cloud and data", "tech staff", "sales software")
_ROOMS = ("office fit-out", "cleaning and upkeep", "office move", "food for staff", "guards and doors", "it support", "signs and stands")  # fmt: skip
_MAKERS = ("software", "ai", "finance", "insurance", "health software", "security", "media and games", "retail and online shops", "education")  # fmt: skip


def usual(kind: str, stage: str, industry: str, post: str = "") -> set[str]:
    """The needs that commonly follow. They only bring a company before the model, which says whether the need is real."""
    found: set[str] = set()
    if kind == "funding":
        found |= {"leaders", "office staff", "insurance", "accounts", "press", "marketing"}
        if stage in ("start", "first rounds", "growing"):
            found |= {*_MONEY, "patents", "staff software"}
        if industry in _MAKERS:
            found |= {*_SOFTWARE, "software built"}
        if industry in ("biotech and pharma", "medical devices"):
            found |= {"science staff", "clinical trials", "drug approval", "drug making", "laboratories"}
        if industry in ("fashion and beauty", "consumer goods", "food and drink", "retail and online shops"):
            found |= {"packaging", "shipping", "warehousing", "shop software", "payments"}
        if industry in ("robotics and hardware", "electronics and chips", "manufacturing", "energy and climate"):
            found |= {"machines", "parts and materials", "tests and approvals"}
    elif kind == "expansion":
        found |= {*_ROOMS, "workers", "staff abroad", "translation", "construction", "machines", "insurance", "law", "staff software", "office staff"}  # fmt: skip
        if industry in ("fashion and beauty", "consumer goods", "food and drink", "retail and online shops", "logistics"):  # fmt: skip
            found |= {"shipping", "warehousing", "packaging", "payments", "shop software"}
    elif kind == "approval":
        found |= {"medical launch", "leaders", "office staff", "press", "drug making", "packaging", "translation", "insurance"}  # fmt: skip
        if industry in _MAKERS:
            found |= {"compliance", "law", "cyber security"}
    elif kind == "acquisition":
        found |= {"accounts", "law", "insurance", "consulting", "brand and website", "staff software", "it support", "translation", "press"}  # fmt: skip
    elif kind in ("customer", "partnership"):
        found |= {"insurance", "workers", "machines", "parts and materials", "tech staff", "compliance", "shipping"}
    elif kind == "rebrand":
        found |= {"signs and stands", "patents", "press", "marketing"}
    elif kind == "launch":
        found |= {"press", "marketing", "translation", "customer service"}
    elif kind == "hiring":
        found |= {"staff software", "workers", "office staff", "tech staff", "training", *_ROOMS}
    elif kind == "leadership":
        found |= _OF_POST.get(group(post), set())
    return found


_POSTS = {
    "marketing": ("market", "brand", "growth", "communicat"),
    "people": ("people", "human", "talent", "hr "),
    "tech": ("techn", "engineer", "product", "digital", "information officer", "data", "cto", "cio"),
    "security": ("security", "ciso", "risk", "compliance"),
    "sales": ("sales", "revenue", "commercial", "customer", "business development"),
    "money": ("financ", "cfo", "account"),
    "supply": ("supply", "operat", "logist", "production", "manufactur"),
}
_OF_POST = {
    "marketing": {"brand and website", "marketing", "press"},
    "people": {"staff software", "staff abroad", "leaders", "office staff", "training"},
    "tech": {"developer tools", "cloud and data", "cyber security", "software built"},
    "security": {"cyber security", "compliance"},
    "sales": {"sales software", "marketing", "office staff", "customer service"},
    "money": {"accounts", "banking", "insurance"},
    "supply": {"shipping", "warehousing", "machines", "packaging"},
}


def group(post: str) -> str:
    """The part of a company that a post belongs to; empty for a head of all."""
    low = f"{post.lower()} "
    return next((name for name, words in _POSTS.items() if any(word in low for word in words)), "")


def listed(words: dict[str, str]) -> str:
    return "; ".join(f"{name} ({what})" for name, what in words.items())
