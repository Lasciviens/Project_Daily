"""The library health report sent with each run (esde_sync_runs.health, at most 16 KB)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from esde_reader import Card, Scan

LIMIT = 15 * 1024  # leaves room under the server's 16 KB check
COVER_EXTENSIONS = (".png", ".jpg", ".jpeg", ".webp")


def _covers(folder: Path) -> Dict[str, int]:
    """Cover files under <media>/<system>/covers as {path without extension: size}."""
    found: Dict[str, int] = {}
    for directory, _, files in os.walk(folder):
        for name in files:
            stem, extension = os.path.splitext(name)
            if extension.lower() not in COVER_EXTENSIONS:
                continue
            relative = os.path.relpath(os.path.join(directory, stem), folder)
            try:
                size = os.stat(os.path.join(directory, name)).st_size
            except OSError:
                continue
            # A real cover wins over an empty file with the same name.
            found[relative] = max(size, found.get(relative, 0))
    return found


def cover_counts(card: Card, games: List[dict]) -> Tuple[int, int]:
    """(games without a cover file, games whose cover file is empty).

    The cover is <media>/<system>/covers/<ROM path without its last extension>
    with .png, .jpg, .jpeg or .webp; nested folders are kept, as the old cover
    matcher did.
    """
    if card.media is None:
        return 0, 0
    by_system: Dict[str, Dict[str, int]] = {}
    missing = empty = 0
    for game in games:
        system = game["system"]
        if system not in by_system:
            by_system[system] = _covers(card.media / system / "covers")
        stem = str(Path(game["path"]).with_suffix(""))
        size = by_system[system].get(stem)
        if size is None:
            missing += 1
        elif size == 0:
            empty += 1
    return missing, empty


def report(scan: Scan, card: Card, queue_left_out: Optional[int] = None,
           collection_enabled: Optional[bool] = None) -> dict:
    games = scan.games
    no_cover, empty_cover = cover_counts(card, games)
    result = {
        "games": len(games),
        "systems": dict(sorted(scan.systems.items())),
        "skipped": dict(scan.counts),
        "no_cover": no_cover,
        "empty_cover": empty_cover,
        "favorites": sum(1 for g in games if g.get("favorite")),
        "broken": sum(1 for g in games if g.get("broken")),
        "never_played": sum(1 for g in games if not g.get("playcount") and not g.get("playtime")),
        "no_description": sum(1 for g in games if not g.get("desc")),
        "roms_from": card.roms_from,
        "missing_rom_examples": list(scan.missing_examples),
    }
    if queue_left_out is not None:
        result["queue_left_out"] = queue_left_out
    if collection_enabled is not None:
        result["play_queue_collection_enabled"] = collection_enabled
    return fit(result)


def fit(result: dict) -> dict:
    """Drop the detail lists first if the report grows past the limit."""
    for detail in ("missing_rom_examples", "systems"):
        if len(json.dumps(result, ensure_ascii=False).encode("utf-8")) <= LIMIT:
            break
        result.pop(detail, None)
    return result
