"""One JSON question over HTTPS, asked again when the other side is busy. The standard library is enough."""

from __future__ import annotations

import json
import math
import os
import ssl
import time
import urllib.error
import urllib.request
from collections.abc import Mapping
from typing import Any

AGENT = "people-finder/0.1 (+https://github.com/Sumora/people-api)"
BUSY = (429, 500, 502, 503, 504)
WHOLE = 85.0  # seconds: no question takes longer, whatever the model, the search and the pages do
_PLACES = ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt")


class Trouble(Exception):
    """The other side gave no answer. The text says why, and holds neither a key nor the question."""

    def __init__(self, service: str, status: int = 0, said: str = "") -> None:
        super().__init__(
            f"{service} gave no answer" + (f" (HTTP {status})" if status else "") + (f": {said}" if said else "")
        )
        self.status = status


def _trust() -> ssl.SSLContext:
    known = ssl.create_default_context()
    if not known.cert_store_stats()["x509_ca"]:
        for place in _PLACES:
            if os.path.exists(place):
                known.load_verify_locations(place)
                break
    return known


_TRUST = _trust()


def ask(
    service: str,
    url: str,
    headers: Mapping[str, str],
    body: Mapping[str, Any] | None,
    seconds: float = 20.0,
    turns: int = 3,
    until: float = math.inf,
) -> dict[str, Any]:
    """The answer as a dictionary, or `Trouble`. `body` None is a GET. After `until` (time.monotonic) nobody is asked or waited for any more."""
    data = None if body is None else json.dumps(body).encode()
    status, said = 0, ""
    for turn in range(turns):
        if turn:
            time.sleep(1.2 * turn)
        left = until - time.monotonic()
        if left < 0.5:
            said = said or "no time left"
            break
        request = urllib.request.Request(
            url,
            data,
            {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": AGENT, **headers},
        )
        try:
            with urllib.request.urlopen(request, timeout=min(seconds, left), context=_TRUST) as answer:
                found = json.load(answer)
            if isinstance(found, dict):
                return found
            said = "no JSON object"
        except urllib.error.HTTPError as error:
            status = error.code
            if status not in BUSY:
                break
        except (OSError, ValueError) as error:
            said = type(error).__name__
    raise Trouble(service, status, said)


def text(service: str, url: str, headers: Mapping[str, str], seconds: float = 20.0) -> str:
    """The same for an answer that is not JSON, asked once."""
    request = urllib.request.Request(url, None, {"User-Agent": AGENT, **headers})
    try:
        with urllib.request.urlopen(request, timeout=seconds, context=_TRUST) as answer:
            return answer.read(5_000_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        raise Trouble(service, error.code) from None
    except OSError as error:
        raise Trouble(service, 0, type(error).__name__) from None
