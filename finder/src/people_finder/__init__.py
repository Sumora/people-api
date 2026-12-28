"""Give it a company's website; it names the person who runs the company, how sure that is, and the page that says so."""

__version__ = "0.1.0"

from .finder import Answer, Finder, NotAWebsite

__all__ = ["Answer", "Finder", "NotAWebsite", "__version__"]
