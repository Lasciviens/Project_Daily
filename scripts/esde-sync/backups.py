"""A copy of the ES-DE game lists before each sync, in the internal Saves folder.

Only made when the game lists changed since the last copy; the newest 30 are
kept. Reads the card, never writes to it. Only files this module named
(YYYY-MM-DD_HH-MM-SS.tar.gz) are ever removed, and only from the backup folder.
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
from typing import List, Optional, Tuple

from esde_reader import Stop

KEEP = 30
NAME = re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:-(\d+))?\.tar\.gz$")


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


def existing(backup_dir: Path) -> List[Path]:
    """This module's backups, oldest first."""
    try:
        entries = list(backup_dir.iterdir())
    except (FileNotFoundError, NotADirectoryError):
        return []
    named = [(m.group(1), int(m.group(2) or 0), p) for p in entries
             for m in [NAME.match(p.name)] if m and p.is_file() and not p.is_symlink()]
    return [p for _, _, p in sorted(named)]


def make(gamelists: Path, backup_dir: Path, last_digest: Optional[str], now: datetime) -> Backup:
    contents, digest = _read(gamelists)
    if not contents:
        raise Stop("No game lists to back up.", "no game lists on the card")
    newest = existing(backup_dir)
    if digest == last_digest and newest:
        return Backup(made=False, path=newest[-1], digest=digest)
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
        target = _free_name(backup_dir, now.strftime("%Y-%m-%d_%H-%M-%S"))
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
        prune(backup_dir)
    except OSError as error:
        raise Stop(f"Could not save the game-list backup in {backup_dir}: {error.strerror}",
                   "could not save the backup") from None
    return Backup(made=True, path=target, digest=digest)


def _free_name(backup_dir: Path, stamp: str) -> Path:
    target = backup_dir / f"{stamp}.tar.gz"
    number = 1
    while target.exists():
        target = backup_dir / f"{stamp}-{number}.tar.gz"
        number += 1
    return target


def prune(backup_dir: Path, keep: int = KEEP) -> int:
    old = existing(backup_dir)[:-keep]
    for path in old:
        path.unlink()
    return len(old)
