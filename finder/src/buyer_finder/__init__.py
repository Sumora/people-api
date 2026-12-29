"""Give it YOUR website; it names companies that have a fresh, provable reason to buy from you, and says what happened, on what day, and why that makes them a buyer."""

from .collector import Collector
from .finder import Answer, Company, Finder, Know, NotAWebsite, Seller

__all__ = ["Answer", "Collector", "Company", "Finder", "Know", "NotAWebsite", "Seller", "find"]


def find(website: str, days: int = 14, search: object = None, use_search: bool = True) -> Answer:
    """One question with the model and the search of the environment."""
    return Finder.from_env().find(website, days, search, use_search)  # type: ignore[arg-type]
