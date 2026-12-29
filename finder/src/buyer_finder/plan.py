"""What the collector searches for: one kind of event, in one trade, in one country at a time.

`turn` counts up for ever, and every turn is one search. The common kinds come round often, the rare ones seldom, and within a kind trades and countries
change with each turn, so that after some days everything has been asked. Your trade or country is missing? Add it: a good first pull request."""

from __future__ import annotations

from math import gcd
from typing import NamedTuple

#: The trades, in the words of a headline.
_YOUNG = (
    "software startup", "AI startup", "fintech", "digital health company", "biotech", "medical device company", "climate tech startup", "robotics startup",
    "cybersecurity startup", "consumer brand", "logistics startup", "food startup", "insurtech", "e-commerce company", "HR tech startup", "defence tech startup",
    "energy startup", "edtech", "proptech", "semiconductor startup", "beauty brand", "legal tech startup", "gaming studio", "agtech startup",
)  # fmt: skip
_COUNTRIES = (
    "United States", "United Kingdom", "Germany", "India", "France", "Canada", "Netherlands", "Australia", "Spain", "Sweden", "Israel", "Singapore", "Ireland",
    "Switzerland", "Italy", "Belgium", "Denmark", "Poland", "United Arab Emirates", "Brazil", "Finland", "Norway", "Austria", "Portugal", "Japan", "Mexico",
    "South Korea", "Saudi Arabia", "Nigeria", "Indonesia", "Kenya", "Czech Republic", "New Zealand", "Turkey",
)  # fmt: skip
_CITIES = (
    "New York", "London", "Berlin", "Chicago", "Leeds", "Manchester", "Austin", "Bengaluru", "Amsterdam", "Boston", "Munich", "Dublin", "Toronto", "Birmingham",
    "Paris", "San Francisco", "Atlanta", "Miami", "Dallas", "Madrid", "Mumbai", "Sydney", "Hamburg", "Edinburgh", "Denver", "Los Angeles", "Seattle", "Bristol",
    "Barcelona", "Hyderabad", "Phoenix", "Philadelphia", "Nashville", "Washington DC", "Melbourne", "Stockholm", "Glasgow", "Houston", "Singapore", "Dubai",
)  # fmt: skip
_STATES = (
    "Texas", "Ohio", "North Carolina", "Georgia", "Tennessee", "Indiana", "South Carolina", "Michigan", "Virginia", "Pennsylvania", "Arizona", "Florida",
    "Kentucky", "Alabama", "Wisconsin", "New York state", "Illinois", "California", "Ontario", "Mexico", "Ireland", "Poland", "Germany", "India", "UK",
)  # fmt: skip
_PLANTS = ("food", "pharmaceutical", "battery", "medical device", "electronics", "packaging", "beverage", "machinery", "plastics", "steel", "car parts", "aerospace")  # fmt: skip
_HEADS = (
    "chief marketing officer", "chief people officer", "chief technology officer", "chief information security officer", "chief financial officer",
    "chief revenue officer", "chief commercial officer", "head of supply chain", "chief operating officer", "vice president of engineering",
)  # fmt: skip
_ROUNDS = ("raises seed funding", "raises Series A", "raises pre-seed", "raises Series B", "raises growth funding", "closes Series C")  # fmt: skip
#: Makers of medicines and devices, and the towns where most of them are.
_CURES = (
    "biotech",
    "therapeutics company",
    "medical device company",
    "medtech",
    "diagnostics company",
    "digital health company",
)
_LABS = ("Boston", "San Diego", "San Francisco", "UK", "Switzerland", "Germany", "New Jersey", "North Carolina", "Philadelphia", "Seattle", "Netherlands", "Denmark", "Israel", "Canada", "")  # fmt: skip
_OLDER = ("software company", "manufacturer", "healthcare group", "retailer", "restaurant chain", "logistics company", "law firm", "engineering firm", "bank", "hotel group", "school", "fashion brand")  # fmt: skip
_CARE = ("clinic", "hospital", "dental practice", "care home", "veterinary clinic", "laboratory", "fertility clinic", "nursery school")  # fmt: skip
_SHOPS = ("restaurant", "coffee chain", "gym", "supermarket", "fashion store", "hotel", "coworking space", "bakery", "cinema", "beauty salon chain")  # fmt: skip


class Theme(NamedTuple):
    often: int  # in one round of all themes
    words: tuple[str, ...]  # with {0} and {1}
    first: tuple[str, ...]
    second: tuple[str, ...] = ("",)


#: In the languages of their newspapers.
_LOCAL = {
    "de": ("Finanzierungsrunde Start-up Millionen Euro", "eröffnet neuen Standort", "neues Werk Spatenstich", "übernimmt Unternehmen Übernahme", "bezieht neues Bürogebäude", "neuer Markenauftritt", "eröffnet neue Filiale", "Mietvertrag Bürofläche unterschrieben"),
    "fr": ("lève millions d'euros start-up", "inaugure nouvelle usine", "ouvre nouveaux bureaux", "acquiert société acquisition", "s'implante en France", "nouvelle identité de marque", "ouvre un magasin"),
    "es": ("cierra ronda de financiación startup", "abre nueva oficina", "inaugura nueva planta", "compra empresa adquisición", "abre nueva tienda", "entra en el mercado"),
    "nl": ("haalt miljoen op startup investering", "opent nieuw kantoor", "nieuw distributiecentrum", "neemt bedrijf over", "nieuwe huisstijl"),
    "it": ("round di finanziamento startup milioni", "inaugura nuovo stabilimento", "apre nuova sede", "acquisisce società"),
    "pt": ("startup recebe aporte milhões", "inaugura nova fábrica", "abre novo escritório"),
    "sv": ("tar in miljoner startup", "öppnar nytt kontor", "bygger ny fabrik"),
    "pl": ("startup pozyskał finansowanie mln", "otwiera nowe biuro", "nowa fabryka"),
}  # fmt: skip

THEMES = (
    Theme(11, _ROUNDS, _YOUNG, _COUNTRIES),
    Theme(3, ("{0} raises Series A financing {1}", "{0} raises seed financing {1}", "{0} closes Series B financing {1}", "{0} raises million {1}"), _CURES, _LABS),
    Theme(4, ("signs lease for new office", "moves to new headquarters", "opens new office", "company leases square feet office space"), _CITIES),
    Theme(2, ("{0} company opens first office abroad", "{0} company enters new market with first office in {1}"), ("software", "consumer", "health", "industrial", "financial", "food"), _COUNTRIES),
    Theme(2, ("{0} plant to be built company announces jobs", "breaks ground on new {0} plant"), _PLANTS, _STATES),
    Theme(1, ("opens new warehouse distribution center", "opens new fulfillment centre", "to expand facility and create jobs"), _STATES),
    Theme(1, ("opens new {0} in {1}",), _CARE, _CITIES),
    Theme(1, ("{0} to open new location in {1}",), _SHOPS, _CITIES),
    Theme(2, ("acquires {0} acquisition completed", "{0} acquired by"), _OLDER, _COUNTRIES),
    Theme(1, ("FDA approves first product company", "receives FDA 510(k) clearance", "FDA grants De Novo marketing authorization", "receives CE mark medical device", "FDA approval new drug launch", "European Commission approves medicine company"), ("biotech", "medical device maker", "diagnostics company", "digital health company")),
    Theme(1, ("first patient dosed in Phase 2 trial", "begins Phase 3 trial", "first patient dosed Phase 1", "signs manufacturing agreement for drug candidate", "FDA clears IND application"), ("biotech", "pharmaceutical company", "medical device company")),
    Theme(1, ("{0} rebrands with new name and identity", "{0} unveils new brand identity", "{0} changes its name to"), _OLDER, ("", "UK", "US", "Germany", "Australia", "Canada", "India")),
    Theme(1, ("appoints {0}", "names new {0}"), _HEADS, ("software company", "biotech", "retailer", "manufacturer", "fintech", "healthcare company", "consumer brand", "startup")),
    Theme(1, ("wins major contract worth million", "awarded contract to supply"), _OLDER, _COUNTRIES),
    Theme(1, ("to hire 100 new employees", "to create new jobs hiring plan", "doubles headcount hiring"), _OLDER, _COUNTRIES),
    Theme(1, ("launches online store direct to consumer", "launches in retail stores nationwide", "expands into new country online shop"), ("fashion brand", "food brand", "beauty brand", "consumer goods company", "pet brand", "drinks brand")),
    Theme(1, ("launches {0} platform", "{0} launches new product"), ("AI agent", "software", "payments", "health app", "security", "developer tool"), ("startup", "scale-up", "")),
    Theme(1, ("files for IPO", "gets banking licence", "receives payment institution license", "granted insurance licence", "completes management buyout", "secures debt financing to expand"), ("fintech", "biotech", "software company", "manufacturer", "consumer company")),
    Theme(1, ("wins planning permission for new {0}", "construction begins on new {0}"), ("factory", "headquarters", "data centre", "hotel", "laboratory", "school", "hospital wing"), ("UK", "Ireland", "US", "Australia", "Canada", "Germany")),
)  # fmt: skip
_ROUND = tuple(at for at, theme in enumerate(THEMES) for _ in range(theme.often)) + ("local",) * 5
#: Beside each other in a round stand different themes.
_ORDER = tuple(_ROUND[at * 11 % len(_ROUND)] for at in range(len(_ROUND)))
_WORDS_OF_LANDS = tuple((words, land) for land, some in _LOCAL.items() for words in some)
assert gcd(11, len(_ROUND)) == 1


def words(turn: int) -> str:
    """The words of the search of this turn."""
    which = _ORDER[turn % len(_ORDER)]
    count = turn // len(_ORDER) * _ORDER.count(which) + _ORDER[: turn % len(_ORDER)].count(which)
    if which == "local":
        return _WORDS_OF_LANDS[count % len(_WORDS_OF_LANDS)][0]
    theme = THEMES[int(which)]
    # Three wheels of different sizes, so that the same three meet again only after a long time.
    said = theme.words[count % len(theme.words)]
    one = theme.first[(count + count // len(theme.words)) % len(theme.first)]
    two = theme.second[_step(count, len(theme.second))]
    if "{0}" in said:
        found = said.format(one, two)
        return " ".join((found if "{1}" in said else f"{found} {two}").split())
    return " ".join(f"{one} {said} {two}".split())


def _step(count: int, size: int) -> int:
    """The first of a list come a little more often: they are the larger ones."""
    return 0 if size == 1 else count * 7 % size if count % 3 else count // 3 % min(size, 8)


def rounds() -> int:
    """So many turns make one round of all themes."""
    return len(_ORDER)
