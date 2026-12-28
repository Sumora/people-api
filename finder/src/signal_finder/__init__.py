"""Give it a company's website; it says what happened there in the last days, why that matters, and names the page that says so."""

from .finder import Answer, Finder, NotAWebsite, Signal

__all__ = ["Answer", "Finder", "NotAWebsite", "Signal", "find"]


def find(website: str, days: int = 7, search: object = None, use_search: bool = True) -> Answer:
    """One question with the model and the search of the environment."""
    return Finder.from_env().find(website, days, search, use_search)  # type: ignore[arg-type]
