"""The small language model that reads the pages. It answers in JSON of a given shape.

    Model.from_env()        GEMINI_API_KEY, or GOOGLE_SERVICE_ACCOUNT (the JSON itself, or a path) for Google Cloud,
                            or OPENAI_URL + OPENAI_MODEL (+ OPENAI_API_KEY) for anything that speaks OpenAI's chat completions

The public test was made with gemini-3.5-flash-lite. How good others are at this nobody has measured yet: a good first pull request."""

from __future__ import annotations

import json
import math
import os
import threading
from collections.abc import Callable, Mapping
from typing import Any

from . import post

NAME = "gemini-3.5-flash-lite"
PRICE = (
    0.30,
    2.50,
)  # dollars for a million tokens, read and written (aistudio.google.com/docs/pricing, 26 December 2026)
_TYPES = {"OBJECT": "object", "STRING": "string", "INTEGER": "integer", "ARRAY": "array"}

Sign = Callable[[], dict[str, str]]


class Model:
    """One model. `usd` says what was spent so far. After `until` (time.monotonic) it is not asked any more."""

    def __init__(
        self, url: str, sign: Sign, name: str = NAME, price: tuple[float, float] = PRICE, openai: bool = False
    ) -> None:
        self.name, self.usd, self.trouble, self.until = name, 0.0, "", math.inf
        self._url, self._sign, self._price, self._openai, self._lock = url, sign, price, openai, threading.Lock()

    def __repr__(self) -> str:
        return f"Model({self.name!r})"

    def copy(self) -> Model:
        """The same model with a bill of its own."""
        return Model(self._url, self._sign, self.name, self._price, self._openai)

    @classmethod
    def from_env(cls, environment: Mapping[str, str] | None = None) -> Model | None:
        found = os.environ if environment is None else environment
        if url := found.get("OPENAI_URL", "").strip():
            key, name = found.get("OPENAI_API_KEY", "").strip(), found.get("OPENAI_MODEL", "").strip()
            if not name:
                raise ValueError("OPENAI_URL also needs OPENAI_MODEL, the name of the model there")
            price = [float(one) for one in found.get("OPENAI_PRICE", "0/0").split("/")]
            return cls(
                f"{url.rstrip('/')}/chat/completions",
                lambda: {"Authorization": f"Bearer {key}"} if key else {},
                name,
                (price[0], price[1]),
                openai=True,
            )
        if key := found.get("GEMINI_API_KEY", "").strip():
            return cls(
                f"https://generativelanguage.googleapis.com/v1beta/models/{NAME}:generateContent",
                lambda: {"x-goog-api-key": key},
            )
        if account := found.get("GOOGLE_SERVICE_ACCOUNT", "").strip():
            project, sign = _google_cloud(account)
            return cls(
                f"https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/publishers/google/models/{NAME}:generateContent",
                sign,
            )
        return None

    def ask(
        self, system: str, user: str, shape: dict[str, Any], most: int = 2_500, think: str = "MINIMAL"
    ) -> dict[str, Any] | None:
        """The answer in the shape that was asked for. None without one, and `trouble` says why. `think` is how long Gemini may think first: MINIMAL, LOW, ..."""
        try:
            question = self._question(system, user, shape, most, think)
            said = post.ask("the model", self._url, self._sign(), question, seconds=45, until=self.until)
            text, read, written = self._answer(said)
            with self._lock:
                self.usd += (read * self._price[0] + written * self._price[1]) / 1e6
            found = json.loads(text)
            return found if isinstance(found, dict) and all(one in found for one in shape["required"]) else None
        except (post.Trouble, KeyError, IndexError, TypeError, ValueError) as error:
            self.trouble = str(error)[:200]
            return None

    def _question(self, system: str, user: str, shape: dict[str, Any], most: int, think: str) -> dict[str, Any]:
        if self._openai:
            return {
                "model": self.name,
                "temperature": 0,
                "max_tokens": most,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "schema": _plain(shape)}},
            }
        return {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": most,
                "thinkingConfig": {"thinkingLevel": think},
                "responseMimeType": "application/json",
                "responseSchema": shape,
            },
        }

    def _answer(self, said: dict[str, Any]) -> tuple[str, int, int]:
        if self._openai:
            usage = said.get("usage") or {}
            return (
                said["choices"][0]["message"]["content"],
                usage.get("prompt_tokens", 0),
                usage.get("completion_tokens", 0),
            )
        usage = said["usageMetadata"]
        parts = said["candidates"][0]["content"]["parts"]
        written = usage.get("candidatesTokenCount", 0) + usage.get("thoughtsTokenCount", 0)
        return (
            "".join(part.get("text", "") for part in parts if not part.get("thought")),
            usage.get("promptTokenCount", 0),
            written,
        )


def _plain(shape: dict[str, Any]) -> dict[str, Any]:
    """The same shape in the words of JSON Schema."""
    new = {key: _TYPES.get(value, value) if key == "type" else value for key, value in shape.items()}
    if "properties" in new:
        new["properties"] = {key: _plain(value) for key, value in new["properties"].items()}
    if "items" in new:
        new["items"] = _plain(new["items"])
    return new


def _google_cloud(account: str) -> tuple[str, Sign]:
    try:
        from google.auth.transport.requests import Request
        from google.oauth2.service_account import Credentials
    except ImportError:
        raise ValueError("GOOGLE_SERVICE_ACCOUNT needs: pip install 'people-finder[vertex]'") from None
    if not account.startswith("{"):
        with open(account, encoding="utf-8") as file:
            account = file.read()
    info, lock = json.loads(account), threading.Lock()
    credentials = Credentials.from_service_account_info(info, scopes=["https://www.googleapis.com/auth/cloud-platform"])

    def sign() -> dict[str, str]:
        with lock:
            if not credentials.valid:
                credentials.refresh(Request())
        return {"Authorization": f"Bearer {credentials.token}"}

    return info["project_id"], sign
