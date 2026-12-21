"""The board's Play Queue as an ES-DE custom collection ("Play Queue").

The one file on the card the sync writes: ES-DE/collections/custom-Play Queue.cfg.
Every line comes from the server's answer, so each one is checked against an
allow-list and against the ROM actually being on the card before it is written.
"""

from __future__ import annotations

import os
from pathlib import Path
import re
import tempfile
from typing import List, Tuple

from esde_reader import Stop, rom_exists

SYSTEM = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,63}")
UNSAFE = re.compile(r"[\x00-\x1f\x7f]")


def _relative(path: str) -> str:
    return path[2:] if path.startswith("./") else path


def lines(games: object, roms: Path) -> Tuple[List[str], int]:
    """Collection lines in queue order, plus how many entries were left out."""
    if not isinstance(games, list):
        raise Stop("The board sent an unreadable Play Queue.", "unreadable Play Queue")
    ordered = []
    for index, game in enumerate(games):
        if not isinstance(game, dict):
            raise Stop("The board sent an unreadable Play Queue.", "unreadable Play Queue")
        order = game.get("order")
        ordered.append((order if type(order) is int else index, index, game))
    ordered.sort(key=lambda item: (item[0], item[1]))
    result, seen, left_out = [], set(), 0
    for _, _, game in ordered:
        system, path = game.get("system"), game.get("path")
        if not isinstance(system, str) or not isinstance(path, str) or not SYSTEM.fullmatch(system):
            left_out += 1
            continue
        relative = _relative(path)
        parts = relative.split("/")
        if (not relative or UNSAFE.search(relative) or relative.startswith("/")
                or any(p in ("", ".", "..") for p in parts)):
            left_out += 1
            continue
        try:
            on_card = rom_exists(roms, system, relative)
        except Stop:
            on_card = False
        line = f"%ROMPATH%/{system}/{relative}"
        if not on_card or line in seen:
            left_out += 1
            continue
        seen.add(line)
        result.append(line)
    return result, left_out


def _content(entries: List[str]) -> bytes:
    return "".join(line + "\n" for line in entries).encode("utf-8")


def needs_write(collection: Path, entries: List[str]) -> bool:
    try:
        return collection.read_bytes() != _content(entries)
    except FileNotFoundError:
        return True


def write(collection: Path, entries: List[str]) -> bool:
    """Replace the collection file atomically; False when it already says the same."""
    if not needs_write(collection, entries):
        return False
    content = _content(entries)
    try:
        collection.parent.mkdir(exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix=".play-queue-", dir=collection.parent)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, collection)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
    except OSError as error:
        raise Stop(f"Could not write {collection}: {error.strerror}", "could not write the Play Queue") from None
    return True
