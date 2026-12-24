"""Size and hashes of the ROM files, so the board finds a game by its file and not only by its name.

Read-only on the card. Every file is worked out once: the state file
rom-hashes.json remembers it by path, size and modified time. (Not the
"fingerprint" of esde_reader, which says whether play figures changed.)

What is computed: size, CRC32, MD5 and SHA1 of the file as it is; and for a ZIP
that holds exactly one real file, that file's size and CRC32 — read from the
ZIP's own directory, never by unpacking it. A ZIP is input like any other: the
directory is read only up to a small limit, and nothing in it names a path.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import os
from pathlib import Path
import stat
import struct
import time
from typing import Callable, Dict, List, Optional, Set, Tuple
import zlib

import sync_state as st
from esde_reader import Card, key

STATE = "rom-hashes.json"
MAX_FILE = 128 * 1024 * 1024  # every cartridge but the biggest DS cards; a disc image or a Switch package is skipped
BUDGET = 60.0                 # seconds of hashing per sync; the rest follows in the next ones
CHUNK = 1024 * 1024
# Files that name other files or start something: their hash says nothing about a game.
NOT_A_ROM = {".m3u", ".m3u8", ".cue", ".gdi", ".ccd", ".toc", ".txt", ".xml", ".cfg", ".conf", ".ini", ".json",
             ".app", ".desktop", ".lnk", ".url", ".webloc", ".bat", ".cmd", ".sh", ".steam", ".scummvm", ".svm",
             ".psvita", ".ps3", ".ps4"}
CLEAR = "clear"               # what the board gets instead of hashes that are no longer the file's
ZIP_END = 22                  # the end record without its comment
ZIP_COMMENT = 65535
ZIP_DIRECTORY = 64 * 1024     # a one-file ZIP's directory is about a hundred bytes; a long one is not one file
OS_CLUTTER = {".ds_store", "thumbs.db", "desktop.ini"}


class Changed(OSError):
    """The file changed while it was being read."""


def zip_content(stream, length: int) -> Optional[Tuple[int, int]]:
    """(size, CRC32) of the only real file in a ZIP, from its directory; None when there is not exactly one."""
    tail_length = min(length, ZIP_END + ZIP_COMMENT)
    stream.seek(length - tail_length)
    tail = stream.read(tail_length)
    end = tail.rfind(b"PK\x05\x06")
    if end < 0 or len(tail) - end < ZIP_END:
        return None
    entries, directory = struct.unpack("<HL", tail[end + 10:end + 16])
    start = length - tail_length + end - directory  # the directory sits right before the end record
    if not 0 < entries <= ZIP_DIRECTORY // 46 or not 46 <= directory <= ZIP_DIRECTORY or start < 0:
        return None
    stream.seek(start)
    data = stream.read(directory)
    found, offset = None, 0
    for _ in range(entries):
        if data[offset:offset + 4] != b"PK\x01\x02" or len(data) < offset + 46:
            return None
        flags = struct.unpack("<H", data[offset + 8:offset + 10])[0]
        crc, _packed, size, name, extra, comment = struct.unpack("<LLLHHH", data[offset + 16:offset + 34])
        entry = data[offset + 46:offset + 46 + name]
        offset += 46 + name + extra + comment
        base = entry.rsplit(b"/", 1)[-1]
        if not base or entry.startswith(b"__MACOSX/") or base.startswith(b"._") \
                or base.decode("latin-1").lower() in OS_CLUTTER:
            continue  # a folder, or what an operating system left there
        if found is not None or flags & 1 or size in (0, 0xFFFFFFFF):
            return None  # a second file, an encrypted one, an empty one, or a size kept elsewhere (ZIP64)
        found = (size, crc)
    return found


def hash_file(path: Path) -> dict:
    """Every value the board takes about one file. OSError when it cannot be read whole."""
    with open(path, "rb") as stream:
        before = os.fstat(stream.fileno())
        crc, md5, sha1, length = 0, hashlib.md5(), hashlib.sha1(), 0
        while True:
            data = stream.read(CHUNK)
            if not data:
                break
            crc = zlib.crc32(data, crc)
            md5.update(data)
            sha1.update(data)
            length += len(data)
        content = zip_content(stream, length) if path.suffix.lower() == ".zip" else None
        after = os.fstat(stream.fileno())
    if length != before.st_size or (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
        raise Changed("the file changed while it was read")
    result = {"size": length, "crc32": f"{crc:08x}", "md5": md5.hexdigest(), "sha1": sha1.hexdigest()}
    if content is not None:
        result.update(content_size=content[0], content_crc32=f"{content[1]:08x}")
    return result


def rom_file(card: Card, game: dict) -> Optional[Tuple[Path, os.stat_result]]:
    """The game's own file and its facts, when it is one worth hashing: a real, non-empty file up to the limit."""
    if Path(game["path"]).suffix.lower() in NOT_A_ROM:
        return None
    base = (card.roms / game["system"]).resolve()
    path = (base / game["path"]).resolve()
    if not path.is_relative_to(base):
        return None
    facts = path.stat()
    # Checked before it is opened: opening a pipe would wait forever.
    if not stat.S_ISREG(facts.st_mode) or not 0 < facts.st_size <= MAX_FILE:
        return None
    return path, facts


def mark(hashes: dict) -> str:
    """What stands for one file's hashes in the list of what the board has."""
    return hashes["sha1"] + str(hashes.get("content_crc32", ""))


class Known:
    """The state file: what was worked out, and what the board has been told."""

    def __init__(self, paths: st.Paths, url: str):
        self._path = paths.state(STATE)
        data = st.load_json(self._path)
        data = data if isinstance(data, dict) and data.get("version") == 1 else {}
        self.url = url
        self.files: Dict[str, dict] = data["files"] if isinstance(data.get("files"), dict) else {}
        same_board = data.get("url") == url and isinstance(data.get("sent"), dict)
        self.sent: Dict[str, str] = data["sent"] if same_board else {}

    def hashes(self, name: str, facts: os.stat_result) -> Optional[dict]:
        entry = self.files.get(name)
        if not isinstance(entry, dict) or not isinstance(entry.get("rom"), dict):
            return None
        same = entry.get("size") == facts.st_size and entry.get("mtime") == facts.st_mtime_ns
        return entry["rom"] if same and isinstance(entry["rom"].get("sha1"), str) else None

    def remember(self, name: str, facts: os.stat_result, hashes: dict) -> None:
        self.files[name] = {"size": facts.st_size, "mtime": facts.st_mtime_ns, "rom": hashes}

    def save(self) -> None:
        st.save_json(self._path, {"version": 1, "url": self.url, "files": self.files, "sent": self.sent})


@dataclass
class Found:
    ready: Dict[str, dict] = field(default_factory=dict)  # key -> the hashes of every file known now
    unsure: Set[str] = field(default_factory=set)         # files that could not even be looked at: nothing to say
    done: int = 0                                         # files worked out this time
    left: int = 0                                         # files left for the next syncs


def collect(card: Card, games: List[dict], first: set, known: Known, clock: Callable[[], float] = time.monotonic,
            budget: float = BUDGET) -> Found:
    """The hashes of the games' files, worked out where they are not known yet.

    The games in `first` (new on the board) come first, then the files that changed since the board got their hashes,
    then the smallest ones, so a minute covers the most games. No new file is started once the budget is spent. A file
    that cannot be read is left out this time.
    """
    out = Found()
    work = []
    for game in games:
        name = key(game)
        try:
            found = rom_file(card, game)
        except (OSError, ValueError):
            out.unsure.add(name)
            continue
        if found is None:
            continue
        path, facts = found
        hashes = known.hashes(name, facts)
        if hashes is not None:
            out.ready[name] = hashes
        else:
            turn = 0 if name in first else 1 if name in known.sent else 2
            work.append((turn, facts.st_size, name, path, facts))
    work.sort(key=lambda item: item[:3])
    started = clock()
    for _, _, name, path, facts in work:
        if clock() - started >= budget:
            out.left += 1
            continue
        try:
            hashes = hash_file(path)
        except (OSError, ValueError):
            continue
        known.remember(name, facts, hashes)
        out.ready[name] = hashes
        out.done += 1
    names = {key(g) for g in games}
    # `sent` is what the board holds, so a game off the card for a while keeps its line there.
    known.files = {name: entry for name, entry in known.files.items() if name in names}
    return out
