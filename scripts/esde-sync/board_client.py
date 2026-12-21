"""Talks to Lasci's Board's esde-sync function. The only place the secret is used.

The secret travels only in the x-esde-secret header, only to
https://<project>.supabase.co, and never to a redirect target. It is removed
from every message this module raises.
"""

from __future__ import annotations

import http.client
import json
import re
import socket
import time
from typing import Callable, Optional, Tuple
import urllib.error
import urllib.request

from esde_reader import Stop

FUNCTION = "esde-sync"
URL_PATTERN = re.compile(r"https://[a-z0-9-]+\.supabase\.co")
ATTEMPTS = 3
TIMEOUT = 60
MAX_ANSWER = 16 * 1024 * 1024
NETWORK_WAIT = 60
PROBE_EVERY = 5

# (url, body, headers, timeout) -> (HTTP status, answer bytes); raises NetworkError.
Transport = Callable[[str, bytes, dict, float], Tuple[int, bytes]]


class Refused(Stop):
    """HTTP 400: the board checked the request, wrote nothing, and would refuse it again."""


class TooManyRuns(Stop):
    """HTTP 409 too_many_runs from report_run: the board keeps a daily limit of run logs."""


class NetworkError(Exception):
    """No answer at all (no network, DNS, timeout, connection dropped)."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward the device secret to a redirect destination.


def urllib_transport(url: str, body: bytes, headers: dict, timeout: float) -> Tuple[int, bytes]:
    opener = urllib.request.build_opener(_NoRedirect())
    request = urllib.request.Request(url, data=body, method="POST", headers=headers)
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, response.read(MAX_ANSWER)
    except urllib.error.HTTPError as error:  # also every 3xx, because redirects are refused
        try:
            return error.code, error.read(MAX_ANSWER)
        finally:
            error.close()
    except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException, OSError) as error:
        # The type name only: urllib's own text can carry the request's details.
        raise NetworkError(type(error).__name__) from None


def socket_probe(host: str) -> bool:
    """Can the board's host be resolved and reached? A plain TCP connect, nothing sent."""
    try:
        with socket.create_connection((host, 443), timeout=PROBE_EVERY):
            return True
    except OSError:
        return False


class Client:
    def __init__(self, base: str, secret: str, transport: Optional[Transport] = None,
                 sleep: Callable[[float], None] = time.sleep, log: Callable[[str], None] = lambda _: None,
                 probe: Optional[Callable[[str], bool]] = None):
        if not URL_PATTERN.fullmatch(base):
            raise Stop("The board address is not a Supabase address.", "board address is not valid")
        if not secret:
            raise Stop("Device secret missing. Run install.sh again.", "device secret missing")
        self.base = base
        self._secret = secret
        self._transport = transport or urllib_transport
        self._sleep = sleep
        self._log = log
        # An injected transport (tests) never probes the real network unless given a probe.
        self._probe = probe or (socket_probe if transport is None else None)
        self._waited = False

    def wait_for_network(self) -> bool:
        """Right after the screen turns off, Wi-Fi may still be waking up: wait up to 60 s."""
        if self._probe is None:
            return True
        host = self.base.split("://", 1)[1]
        for attempt in range(NETWORK_WAIT // PROBE_EVERY + 1):
            if self._probe(host):
                return True
            if attempt == 0:
                self._log(f"Waiting up to {NETWORK_WAIT} s for the network")
            if attempt < NETWORK_WAIT // PROBE_EVERY:
                self._sleep(PROBE_EVERY)
        self._log("Still no network; trying anyway")
        return False

    def redact(self, text: str) -> str:
        return text.replace(self._secret, "[hidden]")

    def call(self, action: str, body: Optional[dict] = None, attempts: int = ATTEMPTS) -> dict:
        wire = json.dumps({"action": action, **(body or {})}, ensure_ascii=False,
                          separators=(",", ":"), allow_nan=False).encode("utf-8")
        headers = {"Content-Type": "application/json", "x-esde-secret": self._secret}
        url = f"{self.base}/functions/v1/{FUNCTION}"
        if not self._waited:
            self._waited = True
            self.wait_for_network()
        for attempt in range(attempts):
            try:
                status, answer = self._transport(url, wire, headers, TIMEOUT)
            except NetworkError:
                status, answer, reason = 0, b"", "no network"
            else:
                reason = f"server error {status}"
            if status == 200:
                result = _object(answer)
                if result is not None and result.get("status") == "ok":
                    return result
                reason = "unreadable answer"
            elif status == 401:
                raise Stop("The board refused the device secret (HTTP 401). Check the secret on both sides.",
                           "device secret refused")
            elif status == 400:
                details = _object(answer) or {}
                errors = details.get("errors") or details.get("error") or "no details"
                text = json.dumps(errors, ensure_ascii=False)[:300]
                raise Refused(self.redact(f"The board refused the {action} request; nothing was written. {text}"),
                              "the board refused the data")
            elif status == 409 and (_object(answer) or {}).get("error") == "too_many_runs":
                raise TooManyRuns(f"The board refused the {action} request: too many runs today.",
                                  "too many runs today")
            elif status and status not in (408, 429) and not 500 <= status < 600:
                raise Stop(f"The board answered HTTP {status} to {action}; stopped.", f"board answered HTTP {status}")
            if attempt + 1 == attempts:
                raise Stop(f"{reason} during {action}; gave up after {attempts} tries.", reason, retry=True)
            delay = 2 ** (attempt + 1)
            self._log(f"{reason} during {action}; retrying in {delay} s")
            self._sleep(delay)
        raise AssertionError("unreachable")


def _object(answer: bytes) -> Optional[dict]:
    try:
        value = json.loads(answer.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    return value if isinstance(value, dict) else None
