"""Reads the ES-DE library on the handheld. Never writes anything.

Python 3 standard library only (runs in Termux). The scan rules are the ones
the RP6 scripts used after their last review: excluded systems, macOS
AppleDouble entries, Switch updates and DLC, games whose ROM is missing,
hidden games, duplicate paths, and refusing to read while ES-DE is still
saving its game lists.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import json
import math
from pathlib import Path
import re
from typing import Dict, List, Optional
import xml.etree.ElementTree as ET


EXCLUDED = {"androidapps", "androidgames", "emulators", "steam", "CLEANUP"}
TEXT_FIELDS = ("path", "name", "desc", "developer", "publisher", "genre",
               "players", "releasedate", "lastplayed")
NUMBER_FIELDS = ("playcount", "playtime")
FLAG_FIELDS = ("hidden", "broken", "favorite")
READ_FIELDS = set(TEXT_FIELDS) | set(NUMBER_FIELDS) | set(FLAG_FIELDS) | {"rating"}
# What a game already on the board gets: play statistics, favorite and broken
# only. Titles and descriptions edited in the app are never overwritten.
UPDATE_FIELDS = ("system", "path", "name", "playcount", "playtime", "lastplayed", "broken", "favorite")
FINGERPRINT_FIELDS = ("playcount", "playtime", "lastplayed", "favorite", "broken")
STORAGE_ROOT = Path("/storage")
MOUNTS_FILE = Path("/proc/self/mounts")
COLLECTION_FILE = "custom-Play Queue.cfg"
# The server refuses an entry above these (esde-sync ESDE_TEXT_LIMITS); text is cut to fit so one
# long description can never block every sync. system/path are the identity and are never cut.
TEXT_LIMITS = {"system": 64, "path": 1024, "name": 500, "desc": 20000, "developer": 500,
               "publisher": 500, "genre": 500, "players": 500}
IDENTITY_FIELDS = ("system", "path")


class Stop(Exception):
    """A clean, already-explained failure.

    `short` is the few words the phone notification shows; `retry` says the
    same run is expected to work later (network, server busy).
    """

    def __init__(self, message: str, short: Optional[str] = None, retry: bool = False):
        super().__init__(message)
        self.short = short or message
        self.retry = retry


def encode(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False, sort_keys=True)


def key(game: dict) -> str:
    return json.dumps([game["system"], game["path"]], ensure_ascii=False, separators=(",", ":"))


# ─── Where the card is ───────────────────────────────────────────────────────

@dataclass(frozen=True)
class Card:
    esde: Path        # the ES-DE folder
    gamelists: Path   # ES-DE/gamelists
    roms: Path        # the ROM root
    roms_from: str    # "option", "settings" or "sibling"
    media: Optional[Path] = None  # ES-DE's downloaded_media folder (covers live here)

    @property
    def settings(self) -> Path:
        return self.esde / "settings" / "es_settings.xml"

    @property
    def collection(self) -> Path:
        return self.esde / "collections" / COLLECTION_FILE


def _has_gamelists(gamelists: Path) -> bool:
    try:
        if not gamelists.is_dir():
            return False
        return any((d / "gamelist.xml").is_file() for d in gamelists.iterdir()
                   if d.name not in EXCLUDED and d.is_dir() and not d.is_symlink())
    except OSError:
        return False


def mounted_volumes(storage_root: Path = STORAGE_ROOT, mounts: Path = MOUNTS_FILE) -> List[Path]:
    """Volumes mounted directly under /storage, from the kernel's mount list.

    Android refuses apps a listing of /storage itself (checked on the Odin 3,
    21.12.2026: "Permission denied"), but every mounted card is in the mount list.
    """
    found = set()
    try:
        lines = mounts.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []
    for line in lines:
        fields = line.split()
        if len(fields) < 2:
            continue
        point = Path(fields[1].replace("\\040", " "))
        if point.parent == storage_root:
            found.add(point)
    return sorted(found)


def candidates(storage_root: Path = STORAGE_ROOT, mounts: Path = MOUNTS_FILE) -> List[Path]:
    """Every place an ES-DE folder may live; the card's id is never hard-coded."""
    entries = set(mounted_volumes(storage_root, mounts))
    try:
        entries.update(storage_root.iterdir())
    except OSError:
        pass  # Android: listing /storage is refused; the mount list above covers it.
    found = []
    for entry in sorted(entries):
        if entry.name in ("emulated", "self"):
            continue
        found.append(entry / "ES-DE" / "gamelists")
    found.append(storage_root / "emulated" / "0" / "ES-DE" / "gamelists")
    return [c for c in found if _has_gamelists(c)]


def _newest_settings(gamelists: Path) -> Optional[float]:
    try:
        return (gamelists.parent / "settings" / "es_settings.xml").stat().st_mtime
    except OSError:
        return None


def read_settings(path: Path) -> Optional[Dict[str, str]]:
    """ES-DE's es_settings.xml as name -> value; None when there is none."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return None
    except OSError as error:
        raise Stop(f"Cannot read {path}: {error.strerror}", "cannot read ES-DE settings") from None
    # The file has no single root element, so it is wrapped like a game list.
    text = re.sub(r"^\s*<\?xml\s[^?]*\?>", "", text, count=1)
    try:
        root = ET.fromstring("<esdeSettings>" + text + "</esdeSettings>")
    except ET.ParseError:
        raise Stop(f"{path} is unreadable. Close ES-DE and try again.", "ES-DE settings unreadable") from None
    return {e.get("name", ""): e.get("value", "") for e in root if e.get("name")}


def detect_card(storage_root: Path = STORAGE_ROOT, gamelists: Optional[Path] = None,
                roms: Optional[Path] = None, mounts: Path = MOUNTS_FILE) -> Card:
    if gamelists is None:
        found = candidates(storage_root, mounts)
        if not found:
            raise Stop("SD card or ES-DE folder not found. Is the card in and storage allowed?",
                       "SD card or ES-DE folder not found")
        if len(found) > 1:
            dated = [(t, c) for c in found for t in [_newest_settings(c)] if t is not None]
            if not dated:
                raise Stop("Several ES-DE folders found and none has settings: "
                           + ", ".join(str(c) for c in found) + ". Use --gamelists.",
                           "several ES-DE folders found")
            found = [max(dated, key=lambda item: item[0])[1]]
        gamelists = found[0]
    gamelists = gamelists.expanduser().resolve()
    if gamelists.name != "gamelists" or "CLEANUP" in gamelists.parts:
        raise Stop("--gamelists must point to the live ES-DE/gamelists folder", "wrong gamelists folder")
    esde = gamelists.parent
    settings = read_settings(esde / "settings" / "es_settings.xml") or {}
    if roms is not None:
        source = "option"
    else:
        configured = settings.get("ROMDirectory", "").strip()
        # Only an absolute path is trusted; placeholders like %ESPATH% are not expanded.
        if configured.startswith("/"):
            roms, source = Path(configured), "settings"
        else:
            roms, source = esde.parent / "ROMs", "sibling"
    media_setting = settings.get("MediaDirectory", "").strip()
    media = Path(media_setting) if media_setting.startswith("/") else esde / "downloaded_media"
    return Card(esde=esde, gamelists=gamelists, roms=rom_location(roms), roms_from=source, media=media)


def rom_location(roms: Path) -> Path:
    result = roms.expanduser().resolve()
    # Actually enumerate: an unreadable or unmounted card must not look like an empty library.
    try:
        empty = not result.is_dir() or not any(result.iterdir())
    except OSError:
        empty = True
    if empty:
        raise Stop(f"ROM folder missing or empty: {result}. Is the SD card mounted?", "ROM folder not found")
    return result


def rom_exists(roms: Path, system: str, path: str) -> bool:
    base = (roms / system).resolve()
    target = (base / path).resolve()
    if not target.is_relative_to(base):
        raise Stop(f"ROM path is outside its system folder: {system} {path}", "unsafe ROM path")
    try:
        target.stat()  # Permission and I/O failures must propagate, not count as missing.
    except FileNotFoundError:
        return False
    return True


# ─── Reading the game lists ──────────────────────────────────────────────────

def addon_reason(system: str, path: str) -> Optional[str]:
    """Only explicit Switch package labels; never guess from a game's title."""
    if system != "switch":
        return None
    stem = Path(path).stem
    # A combined package is still a playable game, not a standalone update.
    if re.search(r"\[BASE\s*\+", stem, re.I):
        return None
    title_ids = set(re.findall(r"\[(0100[0-9a-f]{12})\]", stem, re.I))
    if len(title_ids) == 1 and Path(path).suffix.lower() in {".nsp", ".nsz"}:
        # Switch update ProgramIds have 0x800 set; base applications end in 000.
        if next(iter(title_ids)).lower().endswith("800"):
            return "update_title_id"
    if any(re.fullmatch(r"(?:\d+\s+)?(?:dlcs?|updates?|upgrades?)", p, re.I)
           for p in Path(path).parts[:-1]):
        return "addon_folder"
    if re.search(r"\[(?:DLC|UPD|UPDATE|UPGRADE)(?:\b|[-_])[^\]]*\]", stem, re.I):
        return "addon_package"
    if re.search(r"\sDLC$|\s(?:Update|Upgrade)\s+(?:v?\d[\w.-]*)$", stem, re.I):
        return "addon_package"
    return None


def gamelist_files(gamelists: Path) -> List[Path]:
    files = []
    # Deliberately one level only: never descend into dated CLEANUP snapshots.
    for directory in sorted(gamelists.iterdir()):
        if directory.name in EXCLUDED or not directory.is_dir() or directory.is_symlink():
            continue
        source = directory / "gamelist.xml"
        if source.is_file() and not source.is_symlink():
            files.append(source)
    if not files:
        raise Stop(f"No gamelist.xml files found in {gamelists}", "no game lists on the card")
    return files


def _parse_gamelist(source: Path, roms: Path, counts: Dict[str, int], missing: List[str]) -> List[dict]:
    system = source.parent.name
    # ES-DE writes <alternativeEmulator> beside <gameList> in some systems, so
    # the file is wrapped after removing its XML declaration.
    xml = re.sub(r"^\s*<\?xml\s[^?]*\?>", "", source.read_text(encoding="utf-8-sig"), count=1)
    try:
        document = ET.fromstring("<esdeDocument>" + xml + "</esdeDocument>")
    except ET.ParseError as error:
        raise Stop(f"{source}: unreadable XML ({error}). Close ES-DE and try again.",
                   "a game list is unreadable") from None
    lists = document.findall("gameList")
    if len(lists) != 1:
        raise Stop(f"{source}: expected exactly one <gameList>", "a game list is unreadable")
    games = []
    for index, element in enumerate(lists[0].findall("game")):
        where = f"{source}, game {index + 1}"
        raw: Dict[str, str] = {}
        for child in element:
            if child.tag not in READ_FIELDS:
                continue
            if child.tag in raw:
                raise Stop(f"{where}: duplicate <{child.tag}>", "a game list has a bad entry")
            if child.text is not None and child.text.strip():
                raw[child.tag] = child.text
        if raw.get("path", "").rsplit("/", 1)[-1].startswith("._"):
            counts["sidecars"] += 1  # macOS AppleDouble files, not games
            continue
        for required in ("path", "name"):
            if required not in raw:
                raise Stop(f"{where}: <{required}> is missing", "a game list has a bad entry")
        if addon_reason(system, raw["path"]):
            counts["addons"] += 1
            continue
        if not rom_exists(roms, system, raw["path"]):
            counts["missing_roms"] += 1
            if len(missing) < 10:
                missing.append(f"{system}/{raw['path']}"[:120])
            continue
        game: dict = {"system": system}
        game.update({f: raw[f] for f in TEXT_FIELDS if f in raw})
        # Only XML -> JSON scalar typing; never units, dates or path conversion.
        for f in NUMBER_FIELDS:
            if f in raw:
                if not re.fullmatch(r"[0-9]+", raw[f]):
                    raise Stop(f"{where}: invalid <{f}>", "a game list has a bad entry")
                game[f] = int(raw[f])
        if "rating" in raw:
            try:
                rating = float(raw["rating"])
            except ValueError:
                rating = math.nan
            if not math.isfinite(rating) or not 0 <= rating <= 1:
                raise Stop(f"{where}: invalid <rating>", "a game list has a bad entry")
            game["rating"] = rating
        for f in FLAG_FIELDS:
            if f in raw:
                if raw[f] not in ("true", "false"):
                    raise Stop(f"{where}: invalid <{f}>", "a game list has a bad entry")
                game[f] = raw[f] == "true"
        games.append(game)
    return games


@dataclass
class Scan:
    games: List[dict]
    counts: Dict[str, int]
    missing_examples: List[str] = field(default_factory=list)

    @property
    def systems(self) -> Dict[str, int]:
        result: Dict[str, int] = {}
        for game in self.games:
            result[game["system"]] = result.get(game["system"], 0) + 1
        return result


def scan(card: Card) -> Scan:
    """Every playable game on the card. Refuses while ES-DE is still writing."""
    files = gamelist_files(card.gamelists)

    def digest():
        return {f: hashlib.sha256(f.read_bytes()).hexdigest() for f in files}

    before = digest()
    counts = dict(sidecars=0, addons=0, missing_roms=0, hidden=0, too_long_path=0)
    missing: List[str] = []
    games: List[dict] = []
    seen = set()
    for source in files:
        for game in _parse_gamelist(source, card.roms, counts, missing):
            identity = key(game)
            if identity in seen:
                raise Stop(f"Duplicate game path in {game['system']}: {game['path']}", "duplicate game path")
            seen.add(identity)
            if game.get("hidden"):
                counts["hidden"] += 1  # ES-DE's own "don't show me this"
                continue
            if any(len(game[f]) > TEXT_LIMITS[f] for f in IDENTITY_FIELDS):
                counts["too_long_path"] += 1  # the server would refuse it in every batch
                continue
            games.append(game)
    if digest() != before:
        raise Stop("ES-DE is still saving its game lists. Close ES-DE and try again.",
                   "ES-DE is still saving", retry=True)
    return Scan(games=games, counts=counts, missing_examples=missing)


# ─── What is sent ────────────────────────────────────────────────────────────

def _favorite(game: dict) -> bool:
    # ES-DE writes <favorite> only when it is true, so a missing tag is a real "no".
    return bool(game.get("favorite", False))


def _fit(result: dict) -> dict:
    for field, limit in TEXT_LIMITS.items():
        value = result.get(field)
        if field not in IDENTITY_FIELDS and isinstance(value, str) and len(value) > limit:
            result[field] = value[:limit]
    return result


def full_payload(game: dict) -> dict:
    """A new game: every field the card has (text only, never images), cut to the server's limits."""
    result = {k: v for k, v in game.items() if k != "hidden"}
    result["favorite"] = _favorite(game)
    return _fit(result)


def update_payload(game: dict) -> dict:
    result = {k: game[k] for k in UPDATE_FIELDS if k in game}
    result["favorite"] = _favorite(game)
    return _fit(result)


def hash_payload(game: dict, hashes) -> dict:
    """The file's hashes (or "clear") and what names the game, nothing else: figures edited on the board stay as they are."""
    return _fit({"system": game["system"], "path": game["path"], "name": game["name"], "rom_hashes": hashes})


def fingerprint(game: dict) -> str:
    # A missing number and an explicit zero stay different facts.
    facts = {k: game[k] for k in FINGERPRINT_FIELDS if k in game}
    facts["favorite"] = _favorite(game)
    return hashlib.sha256(encode(facts).encode("utf-8")).hexdigest()


def collection_enabled(settings: Optional[Dict[str, str]]) -> bool:
    names = (settings or {}).get("CollectionSystemsCustom", "")
    return "Play Queue" in [n.strip() for n in names.split(",")]
