"""The library health report sent with each run (esde_sync_runs.health, at most 16 KB)."""

from __future__ import annotations

import json
from typing import Optional

from esde_reader import Card, Scan

LIMIT = 15 * 1024  # leaves room under the server's 16 KB check


def report(scan: Scan, card: Card, queue_left_out: Optional[int] = None,
           collection_enabled: Optional[bool] = None) -> dict:
    games = scan.games
    result = {
        "games": len(games),
        "systems": dict(sorted(scan.systems.items())),
        "skipped": dict(scan.counts),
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
