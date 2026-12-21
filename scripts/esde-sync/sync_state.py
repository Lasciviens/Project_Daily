"""Where the sync keeps its settings and memory, inside Termux's private storage.

Nothing here is on the SD card. The device secret is read here and never
written anywhere by the sync itself.
"""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import fcntl
import json
import os
from pathlib import Path
import re
import tempfile
from typing import Iterator, Mapping, Optional

from esde_reader import Stop

DEFAULT_BACKUP_DIR = Path("/storage/emulated/0/Saves/es-de-gamelists")
DEFAULT_URL = "https://hsaedwwqpcjizeozjbch.supabase.co"
URL_PATTERN = re.compile(r"https://[a-z0-9-]+\.supabase\.co")
LOG_LIMIT = 1024 * 1024
FAILURES_KEPT = 10


@dataclass(frozen=True)
class Paths:
    home: Path
    backup_dir: Path

    @classmethod
    def from_env(cls, environ: Mapping[str, str], backup_dir: Optional[Path] = None) -> "Paths":
        home = Path(environ.get("HOME") or Path.home())
        backup = backup_dir or (Path(environ["ESDE_SYNC_BACKUP_DIR"]) if environ.get("ESDE_SYNC_BACKUP_DIR")
                                else DEFAULT_BACKUP_DIR)
        return cls(home=home, backup_dir=backup)

    @property
    def app_dir(self) -> Path:
        return self.home / ".local/share/esde-sync"

    @property
    def config_dir(self) -> Path:
        return self.home / ".config/esde-sync"

    @property
    def state_dir(self) -> Path:
        return self.home / ".local/state/esde-sync"

    @property
    def tasker_script(self) -> Path:
        return self.home / ".termux/tasker/board-sync"

    def state(self, name: str) -> Path:
        return self.state_dir / name


# ─── Settings and the secret ─────────────────────────────────────────────────

def read_url(paths: Paths) -> str:
    data = load_json(paths.config_dir / "config.json")
    url = (data.get("url") if isinstance(data, dict) else None) or ""
    url = url.rstrip("/") if isinstance(url, str) else ""
    if not URL_PATTERN.fullmatch(url):
        raise Stop("The board address in config.json is missing or not a Supabase address. Run install.sh again.",
                   "board address missing — run install.sh")
    return url


def read_secret(paths: Paths, environ: Mapping[str, str]) -> str:
    """The device secret, or "" when there is none. Never printed or stored by the sync."""
    secret = environ.get("ESDE_SYNC_SECRET", "")
    path = paths.config_dir / "secret"
    if not secret:
        try:
            mode = path.stat().st_mode
        except FileNotFoundError:
            return ""
        if mode & 0o077:
            raise Stop("The secret file can be read by others. Run: chmod 600 ~/.config/esde-sync/secret",
                       "secret file is not private")
        secret = path.read_text(encoding="utf-8").strip()
    # A header value: printable ASCII without spaces, or it could split the request.
    if secret and not re.fullmatch(r"[\x21-\x7e]{8,512}", secret):
        raise Stop("The device secret has characters a request header cannot carry. Set it again with install.sh.",
                   "device secret is not valid")
    return secret


def redact(text: str, secret: str) -> str:
    return text.replace(secret, "[hidden]") if secret else text


# ─── Files ───────────────────────────────────────────────────────────────────

def load_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError):
        return None  # missing, unreadable or half-written: treated as never written


def save_json(path: Path, value) -> None:
    """Write through a same-folder temporary file and an atomic rename."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".esde-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def remove(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass


def append_log(paths: Paths, line: str, secret: str) -> None:
    log = paths.state("sync.log")
    log.parent.mkdir(parents=True, exist_ok=True)
    try:
        if log.stat().st_size > LOG_LIMIT:
            os.replace(log, paths.state("sync.log.1"))
    except FileNotFoundError:
        pass
    with open(log, "a", encoding="utf-8") as stream:
        stream.write(redact(line, secret).rstrip("\n") + "\n")


@contextmanager
def run_lock(paths: Paths) -> Iterator[None]:
    paths.state_dir.mkdir(parents=True, exist_ok=True)
    with open(paths.state("run.lock"), "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Busy() from None
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


class Busy(Exception):
    """Another sync holds the lock."""


# ─── Failures since the last good run ────────────────────────────────────────

def failures(paths: Paths) -> dict:
    data = load_json(paths.state("failures.json"))
    if not isinstance(data, dict) or type(data.get("count")) is not int or data["count"] < 0:
        return {"count": 0, "recent": []}
    recent = data.get("recent") if isinstance(data.get("recent"), list) else []
    return {"count": data["count"], "recent": recent}


def record_failure(paths: Paths, when: str, stage: str, error: str) -> int:
    data = failures(paths)
    data["count"] += 1
    data["recent"] = (data["recent"] + [{"time": when, "stage": stage, "error": error[:200]}])[-FAILURES_KEPT:]
    save_json(paths.state("failures.json"), data)
    return data["count"]
