"""Copies of the ES-DE game lists and the Play Queue file, in the internal Saves folder.

- Game lists: before each sync, only when they changed since the last copy;
  the current custom-Play Queue.cfg goes into the same archive when it exists.
  Named YYYY-MM-DD_HH-MM-SS.tar.gz.
- Play Queue only: before the sync replaces custom-Play Queue.cfg in a run
  that made no game-list copy. Named YYYY-MM-DD_HH-MM-SS_play-queue.tar.gz.

The newest 30 of each kind are kept. Reads the card, never writes to it. Only
files this module named (and its own unfinished .partial-* files) are ever
removed, and only from the backup folder.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import hashlib
import io
import os
from pathlib import Path
import re
import tarfile
import tempfile
from typing import Dict, List, Optional, Tuple

from esde_reader import Stop

KEEP = 30
GAMELISTS = "gamelists"
PLAY_QUEUE = "play-queue"
NAMES: Dict[str, "re.Pattern[str]"] = {
    GAMELISTS: re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:-(\d+))?\.tar\.gz$"),
    PLAY_QUEUE: re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:-(\d+))?_play-queue\.tar\.gz$"),
}
SUFFIX = {GAMELISTS: ".tar.gz", PLAY_QUEUE: "_play-queue.tar.gz"}
PARTIAL = re.compile(r"^\.partial-.*\.tar\.gz$")


@dataclass
class Backup:
    made: bool
    path: Optional[Path]
    digest: str


def gamelist_files(gamelists: Path) -> List[Path]:
    """Every <system>/gamelist.xml, one level deep, no links."""
    found = []
    for directory in sorted(gamelists.iterdir()):
        source = directory / "gamelist.xml"
        if directory.is_dir() and not directory.is_symlink() and source.is_file() and not source.is_symlink():
            found.append(source)
    return found


def _read(gamelists: Path) -> Tuple[List[Tuple[str, bytes]], str]:
    contents = [(f"gamelists/{f.parent.name}/gamelist.xml", f.read_bytes()) for f in gamelist_files(gamelists)]
    digest = hashlib.sha256()
    for name, data in contents:
        digest.update(name.encode("utf-8") + b"\0" + hashlib.sha256(data).digest())
    return contents, digest.hexdigest()


def _queue_file(queue: Optional[Path]) -> List[Tuple[str, bytes]]:
    if queue is None or not queue.is_file() or queue.is_symlink():
        return []
    return [(f"collections/{queue.name}", queue.read_bytes())]


def existing(backup_dir: Path, kind: str = GAMELISTS) -> List[Path]:
    """This module's backups of one kind, oldest first."""
    try:
        entries = list(backup_dir.iterdir())
    except (FileNotFoundError, NotADirectoryError):
        return []
    named = [(m.group(1), int(m.group(2) or 0), p) for p in entries
             for m in [NAMES[kind].match(p.name)] if m and p.is_file() and not p.is_symlink()]
    return [p for _, _, p in sorted(named)]


def remove_partials(backup_dir: Path) -> int:
    """Unfinished archives a stopped run left behind."""
    removed = 0
    try:
        entries = list(backup_dir.iterdir())
    except (FileNotFoundError, NotADirectoryError):
        return 0
    for path in entries:
        if PARTIAL.match(path.name) and path.is_file() and not path.is_symlink():
            path.unlink()
            removed += 1
    return removed


def make(gamelists: Path, backup_dir: Path, last_digest: Optional[str], now: datetime,
         queue: Optional[Path] = None) -> Backup:
    contents, digest = _read(gamelists)
    if not contents:
        raise Stop("No game lists to back up.", "no game lists on the card")
    newest = existing(backup_dir)
    if digest == last_digest and newest:
        return Backup(made=False, path=newest[-1], digest=digest)
    path = _write(backup_dir, GAMELISTS, contents + _queue_file(queue), now)
    return Backup(made=True, path=path, digest=digest)


def make_queue(queue: Path, backup_dir: Path, now: datetime) -> Optional[Path]:
    """The Play Queue file alone, before it is replaced; None when there is no file yet."""
    contents = _queue_file(queue)
    return _write(backup_dir, PLAY_QUEUE, contents, now) if contents else None


def _write(backup_dir: Path, kind: str, contents: List[Tuple[str, bytes]], now: datetime) -> Path:
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
        remove_partials(backup_dir)
        target = _free_name(backup_dir, now.strftime("%Y-%m-%d_%H-%M-%S"), SUFFIX[kind])
        fd, temporary = tempfile.mkstemp(prefix=".partial-", suffix=".tar.gz", dir=backup_dir)
        try:
            with os.fdopen(fd, "wb") as stream:
                with tarfile.open(fileobj=stream, mode="w:gz") as archive:
                    for name, data in contents:
                        info = tarfile.TarInfo(name)
                        info.size = len(data)
                        info.mtime = int(now.timestamp())
                        info.mode = 0o600
                        archive.addfile(info, io.BytesIO(data))
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, target)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        prune(backup_dir, kind)
    except OSError as error:
        raise Stop(f"Could not save the backup in {backup_dir}: {error.strerror}",
                   "could not save the backup") from None
    return target


def _free_name(backup_dir: Path, stamp: str, suffix: str) -> Path:
    target = backup_dir / f"{stamp}{suffix}"
    number = 1
    while target.exists():
        target = backup_dir / f"{stamp}-{number}{suffix}"
        number += 1
    return target


def prune(backup_dir: Path, kind: str = GAMELISTS, keep: int = KEEP) -> int:
    old = existing(backup_dir, kind)[:-keep]
    for path in old:
        path.unlink()
    return len(old)
