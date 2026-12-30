"""Asks the Sumora Free API about a company: who runs it, what it is, what happened there lately, and who could buy from you.

from sumora import Sumora

answer = Sumora().who("acme.com")
if answer["found"]:
    print(answer["name"], answer["job"], answer["sure"], answer["source"])
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

__version__ = "0.1.0"
__all__ = ["Sumora", "SumoraError", "__version__"]

HOME = "https://freeapi.trysumora.com"


def key_file() -> Path:
    """Where `sumora login` keeps the key. The npm package uses the same file."""
    base = os.environ.get("XDG_CONFIG_HOME") or (sys.platform == "win32" and os.environ.get("APPDATA"))
    return Path(base or Path.home() / ".config") / "sumora" / "key"


def find_key() -> str | None:
    said = os.environ.get("SUMORA_API_KEY", "").strip()
    if said:
        return said
    try:
        return key_file().read_text("utf-8").strip() or None
    except OSError:
        return None


class SumoraError(Exception):
    """`code` never changes, the message may. All codes: https://freeapi.trysumora.com/docs#errors"""

    def __init__(self, code: str, message: str, status: int = 0, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.code, self.status, self.retry_after = code, status, retry_after


class _Stay(urllib.request.HTTPRedirectHandler):
    """The key goes to one place only."""

    def redirect_request(self, *_: Any, **__: Any) -> None:
        return None


def send(
    address: str, method: str, headers: dict[str, str], body: Any = None, timeout: float = 120
) -> tuple[int, bytes, dict[str, str]]:
    """Status, body and headers, whatever the status. OSError when there is no answer."""
    if not address.startswith(("https://", "http://")):
        raise ValueError("the address has to begin with https://")
    data = None if body is None else json.dumps(body).encode()
    if data is not None:
        headers = {"Content-Type": "application/json", **headers}
    question = urllib.request.Request(address, data, headers, method=method)
    try:
        with urllib.request.build_opener(_Stay).open(question, timeout=timeout) as answer:
            return answer.status, answer.read(), {k.lower(): v for k, v in answer.headers.items()}
    except urllib.error.HTTPError as error:
        with error:
            return error.code, error.read(), {k.lower(): v for k, v in error.headers.items()}


class Sumora:
    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        search_provider: str = "",
        search_key: str = "",
        timeout: float = 120,
    ) -> None:
        """Without `api_key` it takes SUMORA_API_KEY, then the key that `sumora login` saved. With your own key for a web search answers cost less."""
        self._key = api_key or find_key()
        self.base_url = (base_url or os.environ.get("SUMORA_BASE_URL") or HOME).rstrip("/")
        self.timeout = timeout
        both = search_provider and search_key
        self._own = {"X-Search-Provider": search_provider, "X-Search-Key": search_key} if both else {}

    def who(
        self, website: str, *, company: str = "", country: str = "", fresh: bool = False, idempotency_key: str = ""
    ) -> dict[str, Any]:
        """Who runs this company?"""
        return self._ask("who", fresh, idempotency_key, website=website, company=company, country=country)

    def company(
        self, website: str, *, country: str = "", fresh: bool = False, idempotency_key: str = ""
    ) -> dict[str, Any]:
        """What kind of company is this?"""
        return self._ask("company", fresh, idempotency_key, website=website, country=country)

    def signals(
        self, website: str, *, days: int | None = None, fresh: bool = False, idempotency_key: str = ""
    ) -> dict[str, Any]:
        """What happened there lately?"""
        return self._ask("signals", fresh, idempotency_key, website=website, days=days)

    def buyers(
        self, website: str, *, days: int | None = None, fresh: bool = False, idempotency_key: str = ""
    ) -> dict[str, Any]:
        """Who has a reason to buy from you now? Give it your own website."""
        return self._ask("buyers", fresh, idempotency_key, website=website, days=days)

    def account(self) -> dict[str, Any]:
        """Credit left, used today, and the prices."""
        return self.request("GET", "/v1/account")

    def _ask(self, kind: str, fresh: bool, idempotency_key: str, **asked: Any) -> dict[str, Any]:
        query = {k: v for k, v in asked.items() if v not in (None, "")} | ({"fresh": 1} if fresh else {})
        headers = self._own | ({"Idempotency-Key": idempotency_key} if idempotency_key else {})
        return self.request("GET", f"/v1/{kind}?{urllib.parse.urlencode(query)}", headers=headers)

    def request(
        self,
        method: str,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        needs_key: bool = True,
    ) -> dict[str, Any]:
        if needs_key and not self._key:
            raise SumoraError("no_key", "No key yet. Run `sumora login`, or set SUMORA_API_KEY.", 401)
        all_headers = {"User-Agent": f"sumora-python/{__version__}", **(headers or {})}
        if needs_key:
            all_headers["Authorization"] = f"Bearer {self._key}"
        try:
            status, text, said_headers = send(self.base_url + path, method, all_headers, body, self.timeout)
        except TimeoutError as error:
            raise SumoraError("timeout", f"No answer within {self.timeout:g} seconds.") from error
        except OSError as error:
            slow = isinstance(getattr(error, "reason", None), TimeoutError)
            raise SumoraError(
                "timeout" if slow else "no_connection",
                f"No answer within {self.timeout:g} seconds." if slow else f"Could not reach {self.base_url}.",
            ) from error
        try:
            said = json.loads(text)
        except ValueError:
            said = None
        if not isinstance(said, dict):
            raise SumoraError("not_json", f"{self.base_url} gave no JSON (status {status}).", status)
        if status >= 300:
            wait = said_headers.get("retry-after", "")
            raise SumoraError(
                said.get("error", "error"),
                said.get("message", f"Status {status}"),
                status,
                int(wait) if wait.isdigit() else None,
            )
        return said
