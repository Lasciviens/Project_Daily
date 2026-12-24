#!/usr/bin/env python3
"""Tests for the ES-DE ↔ Lasci's Board device sync (unittest, standard library only).

    python3 -B scripts/esde-sync/test_board_sync.py

Everything runs in temporary folders: a fake card, a fake internal Saves
folder, a fake Termux home, and a fake board behind an injected transport (one
test uses a real local HTTP server for the redirect rule). Nothing touches the
network or a real device.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import http.server
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import threading
import unittest
from unittest import mock
import zipfile
import zlib

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import backups  # noqa: E402
import board_client  # noqa: E402
from board_client import Client, NetworkError, urllib_transport  # noqa: E402
import board_sync  # noqa: E402
import esde_reader as reader  # noqa: E402
from esde_reader import Stop  # noqa: E402
import health  # noqa: E402
import play_queue  # noqa: E402
import rom_hashes  # noqa: E402
import sync_state as st  # noqa: E402

SECRET = "test-device-secret-0123456789"
URL = "https://exampleproject.supabase.co"
CARD = "ABCD-1234"

SNES = """<?xml version="1.0"?>
<alternativeEmulator><label>Snes9x</label></alternativeEmulator>
<gameList>
  <game><path>./Chrono Quest.sfc</path><name>Chrono Quest</name><desc>A time story.</desc>
    <playcount>3</playcount><playtime>5400</playtime><lastplayed>20261220T201500</lastplayed>
    <favorite>true</favorite><image>./images/chrono.png</image></game>
  <game><path>./Puzzle Town.sfc</path><name>Puzzle Town</name></game>
</gameList>
"""
PSX = """<?xml version="1.0"?>
<gameList>
  <game><path>./Night Drive.chd</path><name>Night Drive</name><broken>true</broken></game>
  <game><path>./._Night Drive.chd</path><name>._Night Drive</name></game>
  <game><path>./Lost Disc.chd</path><name>Lost Disc</name></game>
</gameList>
"""
SWITCH = """<?xml version="1.0"?>
<gameList>
  <game><path>./Sky Island [0100ABCD12340000].nsp</path><name>Sky Island</name></game>
  <game><path>./Sky Island [0100ABCD12340800][v65536].nsp</path><name>Sky Island Update</name></game>
</gameList>
"""
GBA = """<?xml version="1.0"?>
<gameList>
  <game><path>./Secret.gba</path><name>Secret</name><hidden>true</hidden></game>
  <game><path>./Pocket Hero.gba</path><name>Pocket Hero</name><playcount>1</playcount></game>
</gameList>
"""
ROMS = {"snes": ["Chrono Quest.sfc", "Puzzle Town.sfc"], "psx": ["Night Drive.chd", "._Night Drive.chd"],
        "switch": ["Sky Island [0100ABCD12340000].nsp", "Sky Island [0100ABCD12340800][v65536].nsp"],
        "gba": ["Secret.gba", "Pocket Hero.gba"]}
SETTINGS = """<?xml version="1.0"?>
<bool name="ShowHiddenGames" value="false" />
<string name="CollectionSystemsCustom" value="Play Queue" />
<string name="ROMDirectory" value="" />
"""


def build_card(storage: Path, name: str = CARD, settings: bool = True) -> Path:
    esde = storage / name / "ES-DE"
    for system, text in (("snes", SNES), ("psx", PSX), ("switch", SWITCH), ("gba", GBA),
                         ("androidapps", "<gameList><game><path>./x.app</path><name>X</name></game></gameList>")):
        (esde / "gamelists" / system).mkdir(parents=True, exist_ok=True)
        (esde / "gamelists" / system / "gamelist.xml").write_text(text, encoding="utf-8")
    for system, files in ROMS.items():
        (storage / name / "ROMs" / system).mkdir(parents=True, exist_ok=True)
        for file in files:
            (storage / name / "ROMs" / system / file).write_bytes(b"rom")
    if settings:
        (esde / "settings").mkdir(exist_ok=True)
        (esde / "settings" / "es_settings.xml").write_text(SETTINGS, encoding="utf-8")
    (esde / "collections").mkdir(exist_ok=True)
    (esde / "collections" / "custom-Favorites Old.cfg").write_text("%ROMPATH%/snes/Puzzle Town.sfc\n")
    return esde


class FakeBoard:
    """The esde-sync function, in memory. `script[action]` lists answers to give first:
    None = answer normally, "network" = no answer, "applied" = do it but lose the answer,
    (status, body) = that HTTP answer."""

    def __init__(self, page_size: int = 500, takes_hashes: bool = False):
        # False = the function before migration 247: it says nothing and ignores the field.
        self.takes_hashes = takes_hashes
        self.hashes = {}
        self.variants = {}
        self.queue = []
        self.runs = []
        self.calls = []
        self.imports = []
        self.bodies = []  # every raw request body, exactly as it left the device
        self.script = {}
        self.page_size = page_size

    def __call__(self, url, body, headers, timeout):
        assert url == f"{URL}/functions/v1/esde-sync", url
        assert headers["x-esde-secret"] == SECRET
        self.bodies.append(body)
        request = json.loads(body)
        action = request["action"]
        self.calls.append(action)
        planned = self.script.get(action, [])
        step = planned.pop(0) if planned else None
        if step == "network":
            raise NetworkError("URLError")
        if isinstance(step, tuple):
            return step[0], json.dumps(step[1]).encode()
        answer = getattr(self, action)(request)
        if step == "applied":
            raise NetworkError("TimeoutError")
        return 200, json.dumps(answer).encode()

    def inventory(self, request):
        rows = [{"esde_system": s, "esde_path": p} for s, p in sorted(self.variants)]
        page = request["page"]
        part = rows[page * self.page_size:(page + 1) * self.page_size]
        return {"status": "ok", "variants": part, "more": (page + 1) * self.page_size < len(rows),
                **({"rom_hashes": True} if self.takes_hashes else {})}

    def import_esde_games(self, request):
        assert request["timezone"] == "Europe/Oslo"
        games = request["games"]
        assert 0 < len(games) <= 150
        self.imports.append(games)
        created = updated = 0
        for game in games:
            identity = (game["system"], game["path"])
            if self.takes_hashes and "rom_hashes" in game:
                if game["rom_hashes"] == "clear":
                    self.hashes.pop(identity, None)
                else:
                    self.hashes[identity] = game["rom_hashes"]
                if set(game) == {"system", "path", "name", "rom_hashes"}:
                    updated += 1  # only the hashes: nothing else of the game changes
                    continue
            if identity in self.variants:
                updated += 1
            else:
                created += 1
            self.variants[identity] = game
        return {"status": "ok", "batch": request["batch"], "received": len(games), "created": created,
                "updated": updated, "skipped": 0, "flagged": sum(1 for g in games if g.get("broken"))}

    def play_queue(self, request):
        return {"status": "ok", "games": self.queue, "skipped": 0}

    def report_run(self, request):
        self.runs.append(request["run"])
        return {"status": "ok"}


class Clock:
    def __init__(self):
        self.moment = datetime(2026, 12, 21, 20, 0, 0, tzinfo=timezone(timedelta(hours=1)))

    def __call__(self):
        self.moment += timedelta(seconds=1)
        return self.moment


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.storage = self.root / "storage"
        (self.storage / "emulated" / "0").mkdir(parents=True)
        (self.storage / "self").mkdir()
        self.esde = build_card(self.storage)
        self.home = self.root / "home"
        self.paths = st.Paths(home=self.home, backup_dir=self.storage / "emulated/0/Saves/es-de-gamelists")
        self.paths.config_dir.mkdir(parents=True)
        (self.paths.config_dir / "config.json").write_text(json.dumps({"url": URL}))
        secret = self.paths.config_dir / "secret"
        secret.write_text(SECRET + "\n")
        secret.chmod(0o600)
        self.board = FakeBoard()
        self.sleeps = []
        self.probes = []
        self.out, self.err = io.StringIO(), io.StringIO()
        self.env = board_sync.Env(paths=self.paths, environ={}, transport=self.board, sleep=self.sleeps.append,
                                  now=Clock(), storage_root=self.storage, mounts=self.root / "no-mounts",
                                  probe=lambda host: self.probes.append(host) or True,
                                  out=self.out, err=self.err)

    def tearDown(self):
        # Every test: the secret travels only in the header, never in a request body.
        for body in self.board.bodies:
            self.assertNotIn(SECRET.encode(), body)
        self._tmp.cleanup()

    def sync(self, *args):
        self.out.seek(0)
        self.out.truncate()
        code = board_sync.main(["sync", *args], self.env)
        lines = self.out.getvalue().splitlines()
        self.assertEqual(len(lines), 1, "sync prints exactly one line on stdout")
        return code, lines[0]

    def card(self):
        return reader.detect_card(self.storage)

    def state(self, name):
        return st.load_json(self.paths.state(name))

    def snapshot(self):
        return {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.root.rglob("*") if p.is_file()}


# ─── Card detection ──────────────────────────────────────────────────────────

class CardDetection(Base):
    def test_one_card_is_found_without_a_hard_coded_id(self):
        card = self.card()
        self.assertEqual(card.esde, self.esde.resolve())
        self.assertEqual(card.roms, (self.storage / CARD / "ROMs").resolve())
        self.assertEqual(card.roms_from, "sibling")

    def test_card_found_from_the_mount_list_when_storage_cannot_be_listed(self):
        # Android 15 refuses apps a listing of /storage (seen on the Odin 3, 21.12.2026);
        # the card is still reachable by name and listed in /proc/self/mounts.
        mounts = self.root / "mounts"
        mounts.write_text(f"/dev/fuse {self.storage / 'emulated'} fuse rw 0 0\n"
                          f"/dev/fuse {self.storage / CARD} fuse rw 0 0\n"
                          "proc /proc proc rw 0 0\n")
        self.storage.chmod(0o300)  # write + enter, no listing
        try:
            if os.access(self.storage, os.R_OK):
                self.skipTest("running as a user that ignores directory permissions")
            card = reader.detect_card(self.storage, mounts=mounts)
            self.assertEqual(card.esde, (self.storage / CARD / "ES-DE").resolve())
            with self.assertRaises(Stop):
                reader.detect_card(self.storage, mounts=self.root / "no-such-mounts")
        finally:
            self.storage.chmod(0o700)

    def test_no_card(self):
        empty = self.root / "empty"
        (empty / "emulated" / "0").mkdir(parents=True)
        with self.assertRaises(Stop) as caught:
            reader.detect_card(empty)
        self.assertEqual(caught.exception.short, "SD card or ES-DE folder not found")

    def test_several_cards_prefer_the_newest_settings(self):
        other = build_card(self.storage, "9999-0000")
        os.utime(other / "settings" / "es_settings.xml", (1, 1))
        self.assertEqual(self.card().esde, self.esde.resolve())
        os.utime(self.esde / "settings" / "es_settings.xml", (0, 0))
        os.utime(other / "settings" / "es_settings.xml", (5, 5))
        self.assertEqual(self.card().esde, other.resolve())

    def test_several_cards_without_settings_refuse_to_guess(self):
        (self.esde / "settings" / "es_settings.xml").unlink()
        build_card(self.storage, "9999-0000", settings=False)
        with self.assertRaises(Stop) as caught:
            self.card()
        self.assertEqual(caught.exception.short, "several ES-DE folders found")

    def test_internal_storage_is_a_candidate_and_emulated_and_self_are_skipped(self):
        (self.storage / "self" / "ES-DE" / "gamelists" / "nes").mkdir(parents=True)
        (self.storage / "self" / "ES-DE" / "gamelists" / "nes" / "gamelist.xml").write_text("<gameList/>")
        os.rename(self.storage / CARD, self.storage / "emulated" / "0" / "moved")
        internal = build_card(self.storage / "emulated", "0")
        self.assertEqual(self.card().esde, internal.resolve())

    def test_rom_directory_from_es_settings_and_option(self):
        elsewhere = self.root / "elsewhere-roms"
        (elsewhere / "snes").mkdir(parents=True)
        (self.esde / "settings" / "es_settings.xml").write_text(
            SETTINGS.replace('name="ROMDirectory" value=""', f'name="ROMDirectory" value="{elsewhere}"'))
        self.assertEqual(self.card().roms, elsewhere.resolve())
        self.assertEqual(self.card().roms_from, "settings")
        (self.esde / "settings" / "es_settings.xml").write_text(
            SETTINGS.replace('name="ROMDirectory" value=""', 'name="ROMDirectory" value="%ESPATH%/ROMs"'))
        self.assertEqual(self.card().roms_from, "sibling")
        option = reader.detect_card(self.storage, roms=elsewhere)
        self.assertEqual(option.roms_from, "option")

    def test_empty_rom_folder_is_not_an_empty_library(self):
        for path in sorted((self.storage / CARD / "ROMs").rglob("*"), reverse=True):
            path.unlink() if path.is_file() else path.rmdir()
        with self.assertRaises(Stop) as caught:
            self.card()
        self.assertEqual(caught.exception.short, "ROM folder not found")


# ─── Scan rules ──────────────────────────────────────────────────────────────

class ScanRules(Base):
    def test_scan_keeps_only_playable_visible_games(self):
        result = reader.scan(self.card())
        names = sorted(g["name"] for g in result.games)
        self.assertEqual(names, ["Chrono Quest", "Night Drive", "Pocket Hero", "Puzzle Town", "Sky Island"])
        self.assertEqual(result.counts, {"sidecars": 1, "addons": 1, "missing_roms": 1, "hidden": 1, "too_long_path": 0})
        self.assertEqual(result.missing_examples, ["psx/./Lost Disc.chd"])
        chrono = next(g for g in result.games if g["name"] == "Chrono Quest")
        self.assertEqual((chrono["playcount"], chrono["playtime"], chrono["favorite"]), (3, 5400, True))
        self.assertNotIn("image", chrono)
        self.assertTrue(next(g for g in result.games if g["name"] == "Night Drive")["broken"])

    def test_switch_addon_rules(self):
        self.assertEqual(reader.addon_reason("switch", "./Game [0100ABCD12340800].nsp"), "update_title_id")
        self.assertIsNone(reader.addon_reason("switch", "./Game [0100ABCD12340000].nsp"))
        self.assertIsNone(reader.addon_reason("switch", "./Game [BASE + UPD] [0100ABCD12340800].nsp"))
        self.assertEqual(reader.addon_reason("switch", "./Updates/Game.nsp"), "addon_folder")
        self.assertEqual(reader.addon_reason("switch", "./Game [DLC] Pack.nsp"), "addon_package")
        self.assertEqual(reader.addon_reason("switch", "./Game Update v1.2.nsp"), "addon_package")
        self.assertIsNone(reader.addon_reason("snes", "./Updates/Game.sfc"))

    def test_duplicates_and_bad_values_are_refused(self):
        gamelist = self.esde / "gamelists" / "gba" / "gamelist.xml"
        gamelist.write_text(GBA.replace("</gameList>", "<game><path>./Pocket Hero.gba</path><name>Again</name></game></gameList>"))
        with self.assertRaises(Stop) as caught:
            reader.scan(self.card())
        self.assertEqual(caught.exception.short, "duplicate game path")
        for bad in ("<playcount>-1</playcount>", "<favorite>yes</favorite>", "<rating>2</rating>",
                    "<playcount>1</playcount><playcount>2</playcount>"):
            gamelist.write_text(GBA.replace("<playcount>1</playcount>", bad))
            with self.assertRaises(Stop, msg=bad):
                reader.scan(self.card())
        gamelist.write_text("<gameList><game><path>./Pocket")
        with self.assertRaises(Stop) as caught:
            reader.scan(self.card())
        self.assertEqual(caught.exception.short, "a game list is unreadable")

    def test_rom_path_outside_its_system_is_refused(self):
        (self.esde / "gamelists" / "gba" / "gamelist.xml").write_text(
            "<gameList><game><path>../snes/Puzzle Town.sfc</path><name>Escape</name></game></gameList>")
        with self.assertRaises(Stop) as caught:
            reader.scan(self.card())
        self.assertEqual(caught.exception.short, "unsafe ROM path")

    def test_refuses_while_es_de_is_still_saving(self):
        original = reader._parse_gamelist
        target = self.esde / "gamelists" / "snes" / "gamelist.xml"

        def parse_then_change(source, *args):
            games = original(source, *args)
            if source.parent.name == "snes":
                target.write_text(SNES.replace("<playcount>3", "<playcount>4"))
            return games

        with mock.patch.object(reader, "_parse_gamelist", parse_then_change):
            with self.assertRaises(Stop) as caught:
                reader.scan(self.card())
        self.assertEqual(caught.exception.short, "ES-DE is still saving")
        self.assertTrue(caught.exception.retry)


# ─── Fingerprints and payloads ───────────────────────────────────────────────

class Fingerprints(unittest.TestCase):
    game = {"system": "snes", "path": "./A.sfc", "name": "A", "desc": "Text", "playcount": 1}

    def test_changes_that_count(self):
        base = reader.fingerprint(self.game)
        for change in ({"playcount": 2}, {"playtime": 60}, {"lastplayed": "20261221T100000"},
                       {"favorite": True}, {"broken": True}):
            self.assertNotEqual(reader.fingerprint({**self.game, **change}), base, change)
        self.assertEqual(reader.fingerprint({**self.game, "desc": "New text", "name": "B"}), base)
        self.assertEqual(reader.fingerprint({**self.game, "favorite": False}), base, "no <favorite> means not a favorite")
        self.assertNotEqual(reader.fingerprint({**self.game, "playcount": 0}),
                            reader.fingerprint({k: v for k, v in self.game.items() if k != "playcount"}))

    def test_payloads(self):
        self.assertEqual(reader.update_payload(self.game),
                         {"system": "snes", "path": "./A.sfc", "name": "A", "playcount": 1, "favorite": False})
        full = reader.full_payload({**self.game, "hidden": False, "favorite": True})
        self.assertEqual(full["desc"], "Text")
        self.assertTrue(full["favorite"])
        self.assertNotIn("hidden", full)

    def test_text_is_cut_to_the_server_limits_but_identity_never(self):
        # One over-long description must not make the server refuse the batch on every run.
        long = {**self.game, "desc": "x" * 25000, "name": "N" * 600, "developer": "d" * 501}
        full = reader.full_payload(long)
        self.assertEqual((len(full["desc"]), len(full["name"]), len(full["developer"])), (20000, 500, 500))
        self.assertEqual(len(reader.update_payload(long)["name"]), 500)
        self.assertEqual(full["path"], "./A.sfc")
        self.assertEqual(reader.TEXT_LIMITS["path"], 1024)
        self.assertEqual(reader.TEXT_LIMITS["system"], 64)


# ─── The sync ────────────────────────────────────────────────────────────────

class Sync(Base):
    def test_first_sync_adds_new_games_backs_up_and_reports(self):
        self.board.variants[("snes", "./Chrono Quest.sfc")] = {}
        code, line = self.sync("--trigger", "sleep")
        self.assertEqual((code, line), (0, "Synced · 1 updated · 4 new · queue 0"))
        self.assertEqual(self.board.calls, ["inventory", "import_esde_games", "play_queue", "report_run"])
        sent = {g["name"]: g for g in self.board.imports[0]}
        self.assertEqual(set(sent["Chrono Quest"]), {"system", "path", "name", "playcount", "playtime",
                                                     "lastplayed", "favorite"})
        self.assertEqual(sent["Puzzle Town"], {"system": "snes", "path": "./Puzzle Town.sfc",
                                               "name": "Puzzle Town", "favorite": False})
        for game in self.board.imports[0]:
            self.assertFalse({"image", "hidden"} & set(game))
        run = self.board.runs[0]
        self.assertEqual((run["trigger"], run["status"], run["games_on_card"], run["created"], run["updated"],
                          run["queue_games"], run["failures_since_last_ok"], run["error"], run["script_version"]),
                         ("sleep", "ok", 5, 4, 1, 0, 0, None, board_sync.SCRIPT_VERSION))
        self.assertGreaterEqual(run["finished_at"], run["started_at"])
        self.assertEqual(len(backups.existing(self.paths.backup_dir)), 1)
        self.assertEqual(self.state("last-run.json")["summary"], line)
        self.assertIsNone(self.state("pending.json"))
        self.assertIn(line, self.paths.state("sync.log").read_text())

    def test_unchanged_card_sends_nothing_and_makes_no_new_backup(self):
        self.sync()
        self.board.calls.clear()
        code, line = self.sync()
        self.assertEqual((code, line), (0, "Synced · no changes · queue 0"))
        self.assertNotIn("import_esde_games", self.board.calls)
        self.assertEqual(len(backups.existing(self.paths.backup_dir)), 1)

    def test_a_favorite_set_in_es_de_is_sent_as_an_update_only(self):
        self.sync()
        gamelist = self.esde / "gamelists" / "snes" / "gamelist.xml"
        gamelist.write_text(SNES.replace("<name>Puzzle Town</name>", "<name>Puzzle Town</name><favorite>true</favorite>"))
        code, line = self.sync()
        self.assertEqual(line, "Synced · 1 updated · queue 0")
        self.assertEqual(self.board.imports[-1], [{"system": "snes", "path": "./Puzzle Town.sfc",
                                                   "name": "Puzzle Town", "favorite": True}])
        self.assertEqual(len(backups.existing(self.paths.backup_dir)), 2, "the changed game lists were backed up")

    def test_full_resends_every_known_game(self):
        self.sync()
        code, line = self.sync("--full")
        self.assertEqual(line, "Synced · 5 updated · queue 0")

    def test_play_queue_collection(self):
        self.board.queue = [
            {"system": "snes", "path": "./Puzzle Town.sfc", "title": "Puzzle Town", "order": 2},
            {"system": "gba", "path": "./Pocket Hero.gba", "title": "Pocket Hero", "order": 1},
            {"system": "psx", "path": "./Lost Disc.chd", "title": "Lost Disc", "order": 3},
            {"system": "snes", "path": "../../etc/passwd", "title": "x", "order": 4},
            {"system": "snes", "path": "./Chrono\nQuest.sfc", "title": "x", "order": 5},
            {"system": "../snes", "path": "./Puzzle Town.sfc", "title": "x", "order": 6},
        ]
        code, line = self.sync()
        self.assertEqual(line, "Synced · 5 new · queue 2")
        collection = self.esde / "collections" / "custom-Play Queue.cfg"
        self.assertEqual(collection.read_text(), "%ROMPATH%/gba/Pocket Hero.gba\n%ROMPATH%/snes/Puzzle Town.sfc\n")
        self.assertEqual(self.board.runs[-1]["health"]["queue_left_out"], 4)
        self.assertEqual((self.esde / "collections" / "custom-Favorites Old.cfg").read_text(),
                         "%ROMPATH%/snes/Puzzle Town.sfc\n", "other collections are never touched")
        self.assertEqual(sorted(p.name for p in collection.parent.iterdir()),
                         ["custom-Favorites Old.cfg", "custom-Play Queue.cfg"], "no temporary file left")
        before = collection.stat().st_mtime_ns
        os.utime(collection, ns=(before - 10**9, before - 10**9))
        self.sync()
        self.assertEqual(collection.stat().st_mtime_ns, before - 10**9, "unchanged content is not rewritten")

    def test_collection_write_is_atomic_and_skips_unchanged(self):
        target = self.root / "collections" / "custom-Play Queue.cfg"
        target.parent.mkdir()
        self.assertTrue(play_queue.write(target, ["%ROMPATH%/a/b.zip"]))
        self.assertFalse(play_queue.write(target, ["%ROMPATH%/a/b.zip"]))
        with mock.patch.object(play_queue.os, "replace", side_effect=OSError(28, "No space left")):
            with self.assertRaises(Stop):
                play_queue.write(target, ["%ROMPATH%/a/c.zip"])
        self.assertEqual(target.read_text(), "%ROMPATH%/a/b.zip\n", "a failed write leaves the old file whole")
        self.assertEqual([p.name for p in target.parent.iterdir()], ["custom-Play Queue.cfg"])
        self.assertTrue(play_queue.write(target, []))
        self.assertEqual(target.read_text(), "")
        with self.assertRaises(Stop):
            play_queue.lines({"not": "a list"}, self.root)

    def test_health_counts(self):
        self.sync()
        report = self.board.runs[0]["health"]
        self.assertEqual((report["games"], report["favorites"], report["broken"], report["never_played"]), (5, 1, 1, 3))
        self.assertEqual(report["skipped"], {"sidecars": 1, "addons": 1, "missing_roms": 1, "hidden": 1, "too_long_path": 0})
        self.assertEqual(report["systems"], {"gba": 1, "psx": 1, "snes": 2, "switch": 1})
        self.assertTrue(report["play_queue_collection_enabled"])
        big = {"systems": {f"s{i}": i for i in range(3000)}, "missing_rom_examples": ["x" * 120] * 10, "games": 1}
        fitted = health.fit(big)
        self.assertNotIn("systems", fitted)
        self.assertLessEqual(len(json.dumps(fitted)), health.LIMIT)

    def test_dry_run_writes_nothing(self):
        self.board.queue = [{"system": "gba", "path": "./Pocket Hero.gba", "title": "Pocket Hero", "order": 1}]
        before = self.snapshot()
        code, line = self.sync("--dry-run")
        self.assertEqual((code, line), (0, "Dry run · 0 to update · 5 new · queue 1 · nothing written"))
        self.assertEqual(self.board.calls, ["inventory", "play_queue"])
        self.assertEqual(self.snapshot(), before)
        self.assertFalse(self.paths.state_dir.exists())

    def test_dry_run_without_a_secret_reads_only_the_card(self):
        (self.paths.config_dir / "secret").unlink()
        code, line = self.sync("--dry-run")
        self.assertEqual((code, line), (0, "Dry run · 5 games on the card · no secret, card only"))
        self.assertEqual(self.board.calls, [])

    def test_run_lock(self):
        self.paths.state_dir.mkdir(parents=True)
        with st.run_lock(self.paths):
            code, line = self.sync()
        self.assertEqual((code, line), (0, "Sync skipped: another sync is already running"))
        self.assertEqual(self.board.calls, [])
        self.assertEqual(self.sync()[0], 0, "the lock is free again afterwards")

    def test_summary_lines_stay_short(self):
        run = board_sync.Run(env=self.env, options=board_sync.Options(), started=self.env.now())
        run.updated, run.created, run.queue_games = 123456, 654321, 999
        self.assertEqual(board_sync.ok_summary(run), "Synced · 123456 updated · 654321 new · queue 999")
        self.assertEqual(len(board_sync.clip("x" * 200)), 80)


class Failures(Base):
    def make_library(self, count):
        lines = "".join(f"<game><path>./Game {i:03}.nes</path><name>Game {i:03}</name><playcount>1</playcount></game>"
                        for i in range(count))
        (self.esde / "gamelists" / "nes").mkdir()
        (self.esde / "gamelists" / "nes" / "gamelist.xml").write_text(f"<gameList>{lines}</gameList>")
        (self.storage / CARD / "ROMs" / "nes").mkdir()
        for i in range(count):
            (self.storage / CARD / "ROMs" / "nes" / f"Game {i:03}.nes").write_bytes(b"rom")

    def test_batches_and_pending_replay_after_a_failed_run(self):
        self.make_library(315)  # 320 games: batches of 150, 150 and 20
        self.board.script["import_esde_games"] = [None, "network", "network", "network"]
        code, line = self.sync()
        self.assertEqual((code, line), (1, "Sync failed: no network — kept for next time"))
        self.assertEqual(self.sleeps, [2, 4])
        self.assertEqual([len(b) for b in self.board.imports], [150])
        pending = self.state("pending.json")
        self.assertEqual(len(pending["games"]), 150)
        self.assertEqual(len(pending["new"]), 150)
        self.assertEqual(len(self.state("fingerprints.json")["games"]), 150, "fingerprints advance per confirmed batch")
        self.assertEqual(self.state("failures.json")["count"], 1)
        self.assertEqual(self.state("failures.json")["recent"][0]["stage"], "send")
        self.assertEqual(self.board.runs, [], "a passing failure is counted by the next good run instead")
        self.assertEqual(self.state("last-run.json")["status"], "failed")

        code, line = self.sync()
        self.assertEqual((code, line), (0, "Synced · 170 new · queue 0"))
        self.assertEqual([len(b) for b in self.board.imports], [150, 150, 20])
        self.assertEqual([g["path"] for g in self.board.imports[1]], [g["path"] for g in pending["games"]],
                         "the pending batch goes first")
        self.assertEqual(len(self.board.variants), 320)
        self.assertEqual(self.board.runs[-1]["failures_since_last_ok"], 1)
        self.assertIsNone(self.state("failures.json"))
        self.assertIsNone(self.state("pending.json"))

    def test_a_lost_answer_is_resent_safely(self):
        self.board.script["import_esde_games"] = ["applied", "applied", "applied"]
        code, line = self.sync()
        self.assertEqual(code, 1)
        self.assertEqual(len(self.board.variants), 5, "the board did write it")
        code, line = self.sync()
        self.assertEqual((code, line), (0, "Synced · 5 updated · queue 0"))
        self.assertEqual(len(self.board.variants), 5)
        self.assertEqual(len(self.board.imports), 4, "three lost answers, then the one resend — nothing more")
        self.assertEqual([g["name"] for g in self.board.imports[3]], [g["name"] for g in self.board.imports[0]])

    def test_pending_batch_is_refreshed_with_the_current_card(self):
        self.board.script["import_esde_games"] = ["network"] * 3
        self.sync()
        gamelist = self.esde / "gamelists" / "snes" / "gamelist.xml"
        gamelist.write_text(SNES.replace("<playcount>3</playcount>", "<playcount>4</playcount>"))
        self.sync()
        chrono = next(g for g in self.board.imports[-1] if g["name"] == "Chrono Quest")
        self.assertEqual(chrono["playcount"], 4)
        self.assertEqual(chrono["desc"], "A time story.", "a game that was new is still sent in full")

    def test_secret_refused(self):
        self.board.script["inventory"] = [(401, {"status": "error", "error": "Unauthorized"})]
        code, line = self.sync()
        self.assertEqual((code, line), (1, "Sync failed: device secret refused"))
        self.assertEqual(self.board.calls, ["inventory"], "no retry and no report with a refused secret")

    def test_refused_batch_is_dropped_and_reported(self):
        self.board.script["import_esde_games"] = [(400, {"status": "validation_error", "errors": {"0": "name is required"}})]
        code, line = self.sync()
        self.assertEqual((code, line), (1, "Sync failed: the board refused the data"))
        self.assertIsNone(self.state("pending.json"), "a refused batch is not resent forever")
        self.assertEqual(self.board.runs[-1]["status"], "failed")
        self.assertIn("name is required", self.board.runs[-1]["error"])
        self.assertEqual(self.board.runs[-1]["failures_since_last_ok"], 1)

    def test_server_errors_are_retried(self):
        self.board.script["inventory"] = [(503, {}), (500, {})]
        self.assertEqual(self.sync()[0], 0)
        self.assertEqual(self.sleeps, [2, 4])
        self.sleeps.clear()
        self.board.script["play_queue"] = [(429, {}), (408, {}), (502, {})]
        self.assertEqual(self.sync(), (1, "Sync failed: server error 502"), "nothing is pending, so nothing is kept")
        self.board.script["inventory"] = [(404, {})]
        self.assertEqual(self.sync(), (1, "Sync failed: board answered HTTP 404"))
        self.board.script["inventory"] = [(200, {"status": "error"})] * 3
        self.assertEqual(self.sync(), (1, "Sync failed: unreadable answer"))

    def test_card_missing_still_fails_and_is_reported(self):
        os.rename(self.storage / CARD, self.root / "card-out")
        code, line = self.sync()
        self.assertEqual((code, line), (1, "Sync failed: SD card or ES-DE folder not found"))
        self.assertEqual(self.board.calls, ["report_run"])
        self.assertEqual((self.board.runs[0]["status"], self.board.runs[0]["failures_since_last_ok"]), ("failed", 1))
        self.assertEqual(self.state("failures.json")["recent"][0]["stage"], "card")

    def test_failures_since_last_ok(self):
        st.save_json(self.paths.state("failures.json"), {"count": 3, "recent": []})
        self.assertEqual(self.sync()[0], 0)
        self.assertEqual(self.board.runs[-1]["failures_since_last_ok"], 3)
        self.assertIsNone(self.state("failures.json"))

    def test_the_secret_never_leaks(self):
        self.board.script["import_esde_games"] = [(400, {"errors": {"0": f"bad {SECRET}"}})]
        self.board.script["report_run"] = [(400, {"errors": f"echo {SECRET}"})]
        self.sync()

        def boom(*args):
            raise RuntimeError(f"exploded with {SECRET}")

        self.assertIn("report_run", self.board.calls, "the failed run's report was sent and checked too")
        self.env.transport = boom
        code, line = self.sync()
        self.assertEqual(line, "Sync failed: unexpected error during inventory")
        written = "".join(p.read_text(errors="replace") for p in self.home.rglob("*")
                          if p.is_file() and p.name != "secret")
        self.assertIn("[hidden]", written)
        for text in (written, self.out.getvalue(), self.err.getvalue(), json.dumps(self.board.runs)):
            self.assertNotIn(SECRET, text)

    def test_secret_file_rules(self):
        secret = self.paths.config_dir / "secret"
        secret.chmod(0o640)
        self.assertEqual(self.sync(), (1, "Sync failed: secret file is not private"))
        self.env.environ = {"ESDE_SYNC_SECRET": SECRET}
        self.assertEqual(self.sync()[0], 0, "the environment variable wins")
        self.env.environ = {"ESDE_SYNC_SECRET": "has a space in it"}
        self.assertEqual(self.sync(), (1, "Sync failed: device secret is not valid"))
        self.env.environ = {}
        secret.unlink()
        self.assertEqual(self.sync(), (1, "Sync failed: device secret missing"))
        self.assertNotIn(SECRET, self.err.getvalue())


# ─── Backups ─────────────────────────────────────────────────────────────────

class Backups(Base):
    def test_backup_only_on_change_and_keep_30(self):
        folder = self.paths.backup_dir
        folder.mkdir(parents=True)
        for day in range(1, 32):
            (folder / f"2026-11-{day:02}_10-00-00.tar.gz").write_bytes(b"old")
        (folder / "notes.txt").write_text("mine")
        gamelists = self.card().gamelists
        made = backups.make(gamelists, folder, None, datetime(2026, 12, 21, 20, 0, 0))
        self.assertTrue(made.made)
        kept = backups.existing(folder)
        self.assertEqual(len(kept), 30)
        self.assertEqual(kept[-1].name, "2026-12-21_20-00-00.tar.gz")
        self.assertEqual(kept[0].name, "2026-11-03_10-00-00.tar.gz")
        self.assertTrue((folder / "notes.txt").exists(), "only its own files are removed")
        again = backups.make(gamelists, folder, made.digest, datetime(2026, 12, 21, 21, 0, 0))
        self.assertFalse(again.made)
        with tarfile.open(made.path) as archive:
            self.assertEqual(archive.extractfile("gamelists/snes/gamelist.xml").read(),
                             (gamelists / "snes" / "gamelist.xml").read_bytes())
            self.assertIn("gamelists/androidapps/gamelist.xml", archive.getnames())
        same_second = backups.make(gamelists, folder, None, datetime(2026, 12, 21, 20, 0, 0))
        self.assertEqual(same_second.path.name, "2026-12-21_20-00-00-1.tar.gz")
        self.assertEqual(backups.existing(folder)[-1], same_second.path)

    def test_backup_failure_stops_the_sync(self):
        self.paths.backup_dir.parent.mkdir(parents=True)
        self.paths.backup_dir.write_text("a file where the folder should be")
        code, line = self.sync()
        self.assertEqual((code, line), (1, "Sync failed: could not save the backup"))
        self.assertNotIn("import_esde_games", self.board.calls)

    def test_backup_folder_comes_from_the_environment(self):
        paths = st.Paths.from_env({"HOME": str(self.home), "ESDE_SYNC_BACKUP_DIR": str(self.root / "b")})
        self.assertEqual(paths.backup_dir, self.root / "b")
        self.assertEqual(st.Paths.from_env({"HOME": "/h"}).backup_dir, st.DEFAULT_BACKUP_DIR)


# ─── The client ──────────────────────────────────────────────────────────────

class ClientRules(unittest.TestCase):
    def test_only_supabase_addresses(self):
        for bad in ("http://exampleproject.supabase.co", "https://evil.example.com",
                    "https://exampleproject.supabase.co.evil.com", "https://exampleproject.supabase.co/x"):
            with self.assertRaises(Stop):
                Client(bad, SECRET)

    def test_redirects_are_never_followed(self):
        hits = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                hits.append((self.path, self.headers.get("x-esde-secret")))
                self.rfile.read(int(self.headers["Content-Length"]))
                self.send_response(302)
                self.send_header("Location", "/stolen")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_address[1]}/functions/v1/esde-sync"
            status, _ = urllib_transport(url, b"{}", {"x-esde-secret": SECRET}, 5)
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(status, 302)
        self.assertEqual([path for path, _ in hits], ["/functions/v1/esde-sync"])
        client = Client(URL, SECRET, transport=lambda *a: (302, b""), sleep=lambda s: None)
        with self.assertRaises(Stop) as caught:
            client.call("inventory")
        self.assertEqual(caught.exception.short, "board answered HTTP 302")

    def test_network_errors_carry_no_details(self):
        with self.assertRaises(NetworkError) as caught:
            urllib_transport("http://127.0.0.1:9/x", b"{}", {}, 2)
        self.assertNotIn("127.0.0.1", str(caught.exception))
        self.assertEqual(board_client.ATTEMPTS, 3)


# ─── Commands ────────────────────────────────────────────────────────────────

class Commands(Base):
    def test_status(self):
        self.board.script["import_esde_games"] = ["network"] * 3
        self.sync()
        self.out.seek(0)
        self.out.truncate()
        self.assertEqual(board_sync.main(["status"], self.env), 0)
        text = self.out.getvalue()
        self.assertIn("Last run: 21.12.2026 20:00 (manual) — Sync failed: no network — kept for next time", text)
        self.assertIn("Waiting to resend: 5 games", text)
        self.assertIn("Failed runs since the last good one: 1", text)
        self.assertIn("(1 kept)", text)
        self.assertNotIn(SECRET, text)
        self.out.seek(0)
        self.out.truncate()
        self.assertEqual(board_sync.main(["status", "--short"], self.env), 0)
        self.assertEqual(self.out.getvalue(),
                         "21.12.2026 20:00 (by hand) · Sync failed: no network — kept for next time\n")

    def test_widget_line_is_one_json_safe_line(self):
        self.assertEqual(board_sync.widget_line(None), "No sync yet")
        line = board_sync.widget_line({"finished_at": "2026-12-21T20:55:10+01:00", "trigger": "sleep",
                                       "summary": 'Sync failed: "odd"\\path\nnext\x00\x1b[1m\x7fend'})
        self.assertEqual(line, "21.12.2026 20:55 (screen off) · Sync failed: 'odd'/path next [1m end")
        long = board_sync.widget_line({"finished_at": "bad", "trigger": "other", "summary": "x" * 400})
        self.assertTrue(long.startswith("unknown time (sync) · x"), long)
        self.assertEqual(len(long), board_sync.WIDGET_LIMIT)
        self.assertTrue(long.endswith("…"))

    def test_doctor(self):
        self.assertEqual(board_sync.main(["doctor"], self.env), 1)
        self.assertIn("FIX   Tasker script missing", self.out.getvalue())
        self.paths.tasker_script.parent.mkdir(parents=True)
        self.paths.tasker_script.write_text("#!/bin/sh\n")
        self.paths.tasker_script.chmod(0o700)
        self.out.seek(0)
        self.out.truncate()
        self.assertEqual(board_sync.main(["doctor"], self.env), 0)
        text = self.out.getvalue()
        self.assertIn("OK    ES-DE shows the Play Queue collection", text)
        self.assertIn("Doctor: all checks passed", text)
        self.assertNotIn(SECRET, text)
        (self.esde / "settings" / "es_settings.xml").write_text(
            SETTINGS.replace("<bool", '<string name="SaveGamelistsMode" value="on exit" /><bool'))
        self.out.seek(0)
        self.out.truncate()
        self.assertEqual(board_sync.main(["doctor"], self.env), 0, "a note is not a problem")
        self.assertIn("NOTE  ES-DE saves its game lists 'on exit'", self.out.getvalue())

    def test_card_command(self):
        self.assertEqual(board_sync.main(["card"], self.env), 0)
        self.assertEqual(self.out.getvalue().strip(), str(self.esde.resolve()))


# ─── Fix round: stuck batches, report failures, folder switch, network wait ──

class FixRound(Base):
    def test_a_batch_failing_three_runs_in_a_row_is_reported_each_time(self):
        self.board.script["import_esde_games"] = ["network"] * 12
        lines = [self.sync()[1] for _ in range(4)]
        self.assertEqual(lines[:2], ["Sync failed: no network — kept for next time"] * 2)
        self.assertEqual(lines[2], "Sync failed: no network — same batch failed 3 runs in a row")
        self.assertEqual(lines[3], "Sync failed: no network — same batch failed 4 runs in a row")
        self.assertEqual([r["status"] for r in self.board.runs], ["failed", "failed"], "runs 3 and 4 report")
        self.assertEqual(self.board.runs[0]["error"], "pending: no network (same batch failed 3 runs in a row)")
        self.assertEqual(self.state("pending.json")["failed_runs"], 4, "the batch stays pending")
        self.assertEqual(self.sync(), (0, "Synced · 5 new · queue 0"))
        self.assertIsNone(self.state("pending.json"))
        self.assertEqual(self.board.runs[-1]["failures_since_last_ok"], 4)

    def test_run_log_failure_after_everything_was_sent(self):
        self.board.script["report_run"] = [(503, {})] * 3
        self.assertEqual(self.sync(), (1, "Synced, but the run log could not be saved"))
        self.assertEqual(len(self.board.variants), 5)
        self.assertIsNone(self.state("pending.json"))
        self.assertEqual(self.state("failures.json")["recent"][0]["stage"], "report")
        self.assertEqual(self.sync(), (0, "Synced · no changes · queue 0"))
        self.assertEqual(self.board.runs[-1]["failures_since_last_ok"], 1)

    def test_too_many_runs_is_not_retried(self):
        self.board.script["report_run"] = [(409, {"status": "error", "error": "too_many_runs"})]
        self.assertEqual(self.sync(), (1, "Sync done, but the board refused the run log (too many runs today)"))
        self.assertEqual(self.board.calls.count("report_run"), 1)
        self.assertEqual(self.sleeps, [])
        self.board.script["inventory"] = [(409, {"error": "something else"})]
        self.assertEqual(self.sync(), (1, "Sync failed: board answered HTTP 409"))

    def test_report_texts_carry_no_control_characters(self):
        (self.esde / "gamelists" / "psx" / "gamelist.xml").write_text(
            PSX.replace("./Lost Disc.chd", "./Lost&#13;Disc&#9;\u0085.chd"))
        self.board.script["import_esde_games"] = [(400, {"errors": {"0": "bad\r\nline\x1b[31m"}})]
        self.sync()
        self.sync()
        self.assertEqual(len(self.board.runs), 2)

        def texts(value):
            if isinstance(value, str):
                yield value
            elif isinstance(value, dict):
                for k, v in value.items():
                    yield k
                    yield from texts(v)
            elif isinstance(value, list):
                for v in value:
                    yield from texts(v)

        for text in texts(self.board.runs):
            self.assertIsNone(board_sync.CONTROL.search(text), repr(text))
        self.assertEqual(self.board.runs[1]["health"]["missing_rom_examples"], ["psx/./LostDisc.chd"])
        self.assertIn('"bad\\r\\nline\\u001b[31m"', self.board.runs[0]["error"], "JSON-escaped, so still readable")

    def test_run_lock_that_cannot_be_opened_is_a_clean_failure(self):
        self.paths.state_dir.parent.mkdir(parents=True)
        self.paths.state_dir.write_text("a file where the folder should be")
        self.assertEqual(self.sync(), (1, "Sync failed: cannot open the run lock"))

    def test_the_es_de_folder_never_switches_silently(self):
        self.assertEqual(self.sync()[0], 0)
        first = self.esde.resolve()
        self.assertEqual(self.state("card.json"), {"esde": str(first)})
        os.rename(self.storage / CARD, self.storage / "EEEE-0000")
        code, line = self.sync()
        self.assertEqual((code, line), (1, "Sync failed: ES-DE folder changed — run with --use-card once to accept"))
        moved = (self.storage / "EEEE-0000" / "ES-DE").resolve()
        self.assertEqual(self.board.runs[-1]["status"], "failed")
        self.assertIn(f"from {first} to {moved}", self.board.runs[-1]["error"])
        self.assertEqual(self.sync("--dry-run")[1],
                         "Dry run failed: ES-DE folder changed — run with --use-card once to accept")
        self.assertEqual(self.sync("--use-card"), (0, "Synced · 5 updated · queue 0"),
                         "accepting the folder resets its fingerprints, so every game is sent once")
        self.assertEqual(self.state("card.json"), {"esde": str(moved)})
        self.assertEqual(self.sync(), (0, "Synced · no changes · queue 0"))

    def test_waits_for_the_network_before_the_first_request(self):
        self.sync()
        self.assertEqual(self.probes, ["exampleproject.supabase.co"], "probed once per run, before the first call")
        answers = iter([False, False, False, True])
        sleeps, said = [], []
        client = Client(URL, SECRET, transport=self.board, sleep=sleeps.append, log=said.append,
                        probe=lambda host: next(answers))
        client.call("play_queue")
        client.call("play_queue")
        self.assertEqual(sleeps, [5, 5, 5])
        self.assertEqual(said, ["Waiting up to 60 s for the network"])
        sleeps.clear()
        client = Client(URL, SECRET, transport=self.board, sleep=sleeps.append, log=said.append,
                        probe=lambda host: False)
        client.call("play_queue")
        self.assertEqual(sleeps, [5] * 12, "60 s at most, then it goes on")
        self.assertEqual(said[-1], "Still no network; trying anyway")


class CoverHealth(Base):
    def test_no_cover_and_empty_cover(self):
        media = self.root / "media"
        covers = media / "snes" / "covers"
        (covers / "Hacks").mkdir(parents=True)
        (covers / "Chrono Quest.PNG").write_bytes(b"png")
        (covers / "Puzzle Town.jpg").write_bytes(b"")
        (covers / "Hacks" / "Star Run.v1.2.webp").write_bytes(b"webp")
        (covers / "Other.txt").write_bytes(b"not a cover")
        (media / "gba" / "covers").mkdir(parents=True)
        (media / "gba" / "covers" / "Pocket Hero.jpeg").write_bytes(b"")
        (media / "gba" / "covers" / "Pocket Hero.png").write_bytes(b"real")
        card = reader.Card(esde=self.esde, gamelists=self.esde / "gamelists", roms=self.root, roms_from="sibling",
                           media=media)
        games = [{"system": "snes", "path": "./Chrono Quest.sfc"}, {"system": "snes", "path": "./Puzzle Town.sfc"},
                 {"system": "snes", "path": "./Hacks/Star Run.v1.2.sfc"}, {"system": "snes", "path": "./Other.sfc"},
                 {"system": "gba", "path": "./Pocket Hero.gba"}, {"system": "psx", "path": "./Night Drive.chd"}]
        self.assertEqual(health.cover_counts(card, games), (2, 1))

    def test_media_folder_from_es_settings_and_counts_in_the_report(self):
        self.assertEqual(self.card().media, self.esde.resolve() / "downloaded_media")
        elsewhere = self.root / "media-elsewhere"
        (self.esde / "settings" / "es_settings.xml").write_text(
            SETTINGS.replace("<bool", f'<string name="MediaDirectory" value="{elsewhere}" /><bool'))
        self.assertEqual(self.card().media, elsewhere)
        self.sync()
        report = self.board.runs[-1]["health"]
        self.assertEqual((report["no_cover"], report["empty_cover"]), (5, 0))


class QueueBackups(Base):
    queue = [{"system": "gba", "path": "./Pocket Hero.gba", "title": "Pocket Hero", "order": 1}]

    def test_the_play_queue_file_is_backed_up_before_it_is_replaced(self):
        collection = self.esde / "collections" / "custom-Play Queue.cfg"
        self.board.queue = list(self.queue)
        self.sync()
        folder = self.paths.backup_dir
        self.assertEqual(backups.existing(folder, backups.PLAY_QUEUE), [], "no file existed before")
        # Only the queue changes: a backup holding just the old file.
        self.board.queue = []
        self.sync()
        queue_only = backups.existing(folder, backups.PLAY_QUEUE)
        self.assertEqual(len(queue_only), 1)
        with tarfile.open(queue_only[0]) as archive:
            self.assertEqual(archive.getnames(), ["collections/custom-Play Queue.cfg"])
            self.assertEqual(archive.extractfile("collections/custom-Play Queue.cfg").read(),
                             b"%ROMPATH%/gba/Pocket Hero.gba\n")
        self.assertEqual(collection.read_text(), "")
        # Game lists and queue change together: the queue file rides in the game-list backup.
        self.board.queue = list(self.queue)
        (self.esde / "gamelists" / "gba" / "gamelist.xml").write_text(GBA.replace("<playcount>1", "<playcount>2"))
        self.sync()
        self.assertEqual(len(backups.existing(folder, backups.PLAY_QUEUE)), 1)
        newest = backups.existing(folder)[-1]
        with tarfile.open(newest) as archive:
            self.assertEqual(archive.extractfile("collections/custom-Play Queue.cfg").read(), b"")
        # Unchanged queue: no backup at all.
        before = sorted(p.name for p in folder.iterdir())
        self.sync()
        self.assertEqual(sorted(p.name for p in folder.iterdir()), before)

    def test_keep_30_of_each_kind_and_remove_partials(self):
        folder = self.paths.backup_dir
        folder.mkdir(parents=True)
        for day in range(1, 32):
            (folder / f"2026-11-{day:02}_10-00-00_play-queue.tar.gz").write_bytes(b"old")
            (folder / f"2026-11-{day:02}_10-00-00.tar.gz").write_bytes(b"old")
        (folder / ".partial-abc123.tar.gz").write_bytes(b"half")
        queue = self.root / "custom-Play Queue.cfg"
        queue.write_text("%ROMPATH%/a/b.zip\n")
        made = backups.make_queue(queue, folder, datetime(2026, 12, 21, 20, 0, 0))
        self.assertEqual(made.name, "2026-12-21_20-00-00_play-queue.tar.gz")
        self.assertEqual(len(backups.existing(folder, backups.PLAY_QUEUE)), 30)
        self.assertEqual(len(backups.existing(folder)), 31, "game-list backups are counted on their own")
        self.assertFalse((folder / ".partial-abc123.tar.gz").exists())
        self.assertIsNone(backups.make_queue(self.root / "missing.cfg", folder, datetime(2026, 12, 21)))


class RomHashes(Base):
    """Size and hashes of the ROM files: worked out once per file, after the play figures, never in their way."""

    def setUp(self):
        super().setUp()
        self.board.takes_hashes = True
        self.roms = self.storage / CARD / "ROMs"
        self.time = [0.0]
        self.env.clock = lambda: self.time[0]

    def rom(self, system, name, data):
        path = self.roms / system / name
        path.write_bytes(data)
        return path

    def hashed(self):
        """The batches that carry hashes."""
        return [b for b in self.board.imports if any("rom_hashes" in g for g in b)]

    @staticmethod
    def facts(data):
        return {"size": len(data), "crc32": f"{zlib.crc32(data):08x}", "md5": hashlib.md5(data).hexdigest(),
                "sha1": hashlib.sha1(data).hexdigest()}

    def test_first_sync_sends_the_figures_first_then_each_file_once(self):
        self.assertEqual(self.sync(), (0, "Synced · 5 new · queue 0"))
        self.assertEqual(self.board.calls, ["inventory", "import_esde_games", "play_queue", "report_run", "import_esde_games"])
        figures, hashes = self.board.imports
        self.assertFalse(any("rom_hashes" in g for g in figures))
        self.assertEqual(len(hashes), 5)
        self.assertEqual({tuple(sorted(g)) for g in hashes}, {("name", "path", "rom_hashes", "system")})
        self.assertEqual(self.board.hashes[("snes", "./Chrono Quest.sfc")], self.facts(b"rom"))
        with mock.patch.object(rom_hashes, "hash_file", side_effect=AssertionError("a known file is not read again")):
            self.assertEqual(self.sync(), (0, "Synced · no changes · queue 0"))
        self.assertEqual(len(self.board.imports), 2, "nothing is sent again")

    def test_a_game_already_on_the_board_is_sent_again_once_without_its_figures(self):
        self.board.takes_hashes = False
        self.sync()
        self.assertEqual((len(self.board.imports), self.hashed()), (1, []), "the older function gets no hashes")
        self.board.takes_hashes = True
        code, line = self.sync()
        self.assertEqual((code, line), (0, "Synced · no changes · queue 0"), "the owner's numbers stay about play")
        self.assertEqual(len(self.hashed()), 1)
        self.assertTrue(all(set(g) == {"system", "path", "name", "rom_hashes"} for g in self.hashed()[0]))
        self.sync()
        self.assertEqual(len(self.hashed()), 1)

    def test_a_changed_file_is_worked_out_and_sent_again(self):
        self.sync()
        path = self.rom("snes", "Chrono Quest.sfc", b"another dump")
        os.utime(path, ns=(10**18, 10**18))
        self.sync()
        self.assertEqual([g["path"] for g in self.hashed()[-1]], ["./Chrono Quest.sfc"])
        self.assertEqual(self.hashed()[-1][0]["rom_hashes"], self.facts(b"another dump"))
        # Only its date changed: worked out again, the board knows it already.
        os.utime(path, ns=(2 * 10**18, 2 * 10**18))
        before = len(self.board.imports)
        self.sync()
        self.assertEqual(len(self.board.imports), before)

    def test_full_sync_and_another_board_get_every_hash_again(self):
        self.sync()
        self.sync("--full")
        self.assertEqual([len(b) for b in self.hashed()], [5, 5])
        self.assertTrue(all("playcount" not in g for g in self.hashed()[-1]))
        state = self.state("rom-hashes.json")
        self.assertEqual((state["url"], len(state["sent"]), len(state["files"])), (URL, 5, 5))
        known = rom_hashes.Known(self.paths, "https://other.supabase.co")
        self.assertEqual((known.sent, len(known.files)), ({}, 5), "another board has been told nothing; the files stay known")

    def test_a_game_deleted_on_the_board_gets_its_hashes_again(self):
        self.sync()
        del self.board.variants[("gba", "./Pocket Hero.gba")]
        self.assertEqual(self.sync(), (0, "Synced · 1 new · queue 0"))
        self.assertEqual([g["path"] for g in self.hashed()[-1]], ["./Pocket Hero.gba"])

    def test_the_minute_new_games_first_then_the_smallest(self):
        self.board.variants = {("snes", "./Chrono Quest.sfc"): {}, ("snes", "./Puzzle Town.sfc"): {},
                               ("psx", "./Night Drive.chd"): {}, ("gba", "./Pocket Hero.gba"): {}}
        self.rom("switch", "Sky Island [0100ABCD12340000].nsp", b"n" * 900)  # the only new game, and the biggest file
        self.rom("snes", "Chrono Quest.sfc", b"c" * 500)
        self.rom("psx", "Night Drive.chd", b"d" * 20)
        self.rom("gba", "Pocket Hero.gba", b"g" * 10)
        real, order = rom_hashes.hash_file, []

        def slow(path):
            order.append(path.name)
            self.time[0] += 25
            return real(path)

        with mock.patch.object(rom_hashes, "hash_file", side_effect=slow):
            self.assertEqual(self.sync()[0], 0)
            self.assertEqual(order, ["Sky Island [0100ABCD12340000].nsp", "Puzzle Town.sfc", "Pocket Hero.gba"],
                             "no new file after 60 seconds")
            self.assertIn("ROM hashes: 3 files worked out, 2 left for the next syncs", self.err.getvalue())
            self.assertEqual(len(self.hashed()[-1]), 3)
            self.sync()
            self.assertEqual(order[3:], ["Night Drive.chd", "Chrono Quest.sfc"], "the rest follows")
        self.assertEqual(len(self.board.hashes), 5)

    def test_what_has_no_hash_of_its_own_is_left_out(self):
        self.rom("snes", "Chrono Quest.sfc", b"")
        big = self.rom("snes", "Puzzle Town.sfc", b"")
        with open(big, "wb") as stream:
            stream.truncate(rom_hashes.MAX_FILE + 1)
        folder = self.roms / "gba" / "Pocket Hero.gba"
        folder.unlink()
        folder.mkdir()
        (folder / "disc.bin").write_bytes(b"x")
        self.sync()
        self.assertEqual(sorted(self.board.hashes), [("psx", "./Night Drive.chd"), ("switch", "./Sky Island [0100ABCD12340000].nsp")],
                         "an empty file, one over the limit and a folder have none")
        card, facts = self.card(), {"system": "snes", "name": "x"}
        for name in ("Disc.m3u", "Disc.CUE", "Start.desktop"):
            self.rom("snes", name, b"text")
            self.assertIsNone(rom_hashes.rom_file(card, {**facts, "path": f"./{name}"}), name)
        os.mkfifo(self.roms / "snes" / "Pipe.sfc")
        self.assertIsNone(rom_hashes.rom_file(card, {**facts, "path": "./Pipe.sfc"}), "a pipe is never opened")
        self.assertIsNone(rom_hashes.rom_file(card, {**facts, "path": "../gba/Secret.gba"}), "never outside its system")

    def test_hashes_that_are_no_longer_the_files_are_cleared_once(self):
        self.sync()
        chrono = ("snes", "./Chrono Quest.sfc")
        path = self.roms / "snes" / "Chrono Quest.sfc"
        real = rom_hashes.hash_file

        def unreadable(file):
            if file == path.resolve():
                raise OSError(5, "Input/output error")
            return real(file)

        def too_big():
            with open(path, "wb") as stream:
                stream.truncate(rom_hashes.MAX_FILE + 1)

        for label, change, reader_ in (("over the limit", too_big, real), ("empty", lambda: path.write_bytes(b""), real),
                                       ("unreadable", lambda: path.write_bytes(b"new bytes"), unreadable)):
            path.write_bytes(b"rom")
            self.sync()
            self.assertIn(chrono, self.board.hashes, label)
            change()
            with mock.patch.object(rom_hashes, "hash_file", side_effect=reader_):
                self.assertEqual(self.sync(), (0, "Synced · no changes · queue 0"), label)
                self.assertNotIn(chrono, self.board.hashes, label)
                self.assertEqual(self.hashed()[-1], [{"system": "snes", "path": "./Chrono Quest.sfc", "name": "Chrono Quest",
                                                     "rom_hashes": "clear"}], label)
                before = len(self.board.imports)
                self.sync()
                self.assertEqual(len(self.board.imports), before, f"{label}: said once")
        self.assertIn("cleared for 1 whose file changed", self.err.getvalue())
        self.assertEqual(len(self.board.hashes), 4)

    def test_a_changed_file_that_waits_for_its_turn_has_no_hash_meanwhile(self):
        self.sync()
        for name in ("Chrono Quest.sfc", "Puzzle Town.sfc"):
            self.rom("snes", name, b"changed " * 9)
        real, order = rom_hashes.hash_file, []

        def slow(path):
            order.append(path.name)
            self.time[0] += 61
            return real(path)

        with mock.patch.object(rom_hashes, "hash_file", side_effect=slow):
            self.sync()
            self.assertEqual({p: h == self.facts(b"changed " * 9) for (s, p), h in self.board.hashes.items() if s == "snes"},
                             {"./Chrono Quest.sfc": True}, "one worked out, the other cleared — neither holds the old one")
            self.sync()
        self.assertEqual(order, ["Chrono Quest.sfc", "Puzzle Town.sfc"])
        self.assertEqual(self.board.hashes[("snes", "./Puzzle Town.sfc")], self.facts(b"changed " * 9))

    def test_changed_files_come_before_ones_the_board_never_had(self):
        self.board.takes_hashes = False
        self.sync()
        self.board.takes_hashes = True
        known = rom_hashes.Known(self.paths, URL)
        known.files, known.sent = {}, {reader.key({"system": "snes", "path": "./Chrono Quest.sfc"}): "old"}
        known.save()
        self.rom("snes", "Chrono Quest.sfc", b"c" * 900)
        real, order = rom_hashes.hash_file, []
        with mock.patch.object(rom_hashes, "hash_file", side_effect=lambda path: order.append(path.name) or real(path)):
            self.sync()
        self.assertEqual((order[0], len(order)), ("Chrono Quest.sfc", 5))

    def test_a_file_that_cannot_even_be_looked_at_changes_nothing(self):
        self.sync()
        with mock.patch.object(rom_hashes, "rom_file", side_effect=OSError(5, "Input/output error")):
            self.assertEqual(self.sync()[0], 0)
        self.assertEqual((len(self.board.hashes), len(self.board.imports)), (5, 2))

    def test_a_run_killed_while_it_hashes_is_on_record_as_good(self):
        class Killed(BaseException):
            pass

        with mock.patch.object(rom_hashes, "hash_file", side_effect=Killed):
            with self.assertRaises(Killed):
                board_sync.main(["sync"], self.env)
        last = self.state("last-run.json")
        self.assertEqual((last["status"], last["summary"]), ("ok", "Synced · 5 new · queue 0"))
        self.assertIn("manual sync ok: Synced · 5 new · queue 0", self.paths.state("sync.log").read_text())
        self.assertIsNone(self.state("failures.json"))
        self.assertEqual(self.sync(), (0, "Synced · no changes · queue 0"))
        self.assertEqual(len(self.board.hashes), 5)
        log = self.paths.state("sync.log").read_text()
        self.assertEqual((log.count("Synced · 5 new"), log.count("ROM hashes sent for 5 games")), (1, 1), "each line once")

    def test_a_file_that_cannot_be_read_is_skipped_never_a_failed_sync(self):
        real = rom_hashes.hash_file

        def broken(path):
            if path.name == "Puzzle Town.sfc":
                raise OSError(5, "Input/output error")
            return real(path)

        with mock.patch.object(rom_hashes, "hash_file", side_effect=broken):
            self.assertEqual(self.sync(), (0, "Synced · 5 new · queue 0"))
        self.assertEqual(len(self.board.hashes), 4)
        self.sync()
        self.assertEqual(len(self.board.hashes), 5, "tried again by the next sync")

    def test_a_file_that_changes_while_it_is_read_is_left_out(self):
        path = self.rom("snes", "Chrono Quest.sfc", b"a" * 100)
        real = zlib.crc32

        def touch(data, value=0):
            os.utime(path, ns=(10**18, 10**18))
            return real(data, value)

        with mock.patch.object(rom_hashes.zlib, "crc32", side_effect=touch):
            with self.assertRaises(rom_hashes.Changed):
                rom_hashes.hash_file(path)

    def test_nothing_about_hashes_fails_or_repeats_a_sync(self):
        self.board.script["import_esde_games"] = [None, "network"]
        self.assertEqual(self.sync(), (0, "Synced · 5 new · queue 0"))
        self.assertEqual(self.board.calls.count("import_esde_games"), 2, "one try; the next sync sends them")
        self.assertIsNone(self.state("pending.json"))
        self.assertIsNone(self.state("failures.json"))
        self.assertEqual(self.board.runs[-1]["status"], "ok")
        self.assertIn("ROM hashes stopped (no network)", self.err.getvalue())
        self.board.script["import_esde_games"] = [(400, {"status": "validation_error", "errors": {"0": "no"}})]
        self.assertEqual(self.sync()[0], 0)
        self.assertEqual(self.board.hashes, {})
        with mock.patch.object(rom_hashes, "collect", side_effect=Stop("The sync took too long and was stopped.", "took too long")):
            self.assertEqual(self.sync(), (0, "Synced · no changes · queue 0"))
        with mock.patch.object(rom_hashes, "hash_file", side_effect=AssertionError("already worked out")):
            self.assertEqual(self.sync()[0], 0)
        self.assertEqual(len(self.board.hashes), 5)

    def test_a_failed_sync_hashes_nothing(self):
        self.board.script["import_esde_games"] = ["network"] * 3
        with mock.patch.object(rom_hashes, "hash_file", side_effect=AssertionError("not before the figures are sent")):
            self.assertEqual(self.sync()[0], 1)

    def test_preview_writes_and_hashes_nothing(self):
        before = self.snapshot()
        with mock.patch.object(rom_hashes, "hash_file", side_effect=AssertionError("a preview reads no ROM")):
            self.assertEqual(self.sync("--dry-run")[0], 0)
        self.assertEqual(self.snapshot(), before)

    def test_an_odd_state_file_is_started_over(self):
        for odd in ("[]", '{"version":2}', '{"version":1,"files":[],"sent":7}', '{"version":1,"url":"%s","files":{"x":3},"sent":{}}' % URL):
            self.paths.state_dir.mkdir(parents=True, exist_ok=True)
            self.paths.state("rom-hashes.json").write_text(odd)
            self.assertEqual(self.sync()[0], 0, odd)
        self.assertEqual(len(self.board.hashes), 5)

    # ── ZIPs ──
    def zip(self, files, name="Chrono Quest.zip", method=zipfile.ZIP_DEFLATED, comment=b"", before=b""):
        path = self.roms / "snes" / name
        with zipfile.ZipFile(path, "w", method) as archive:
            for entry, data in files:
                archive.writestr(entry, data)
            archive.comment = comment
        if before:
            path.write_bytes(before + path.read_bytes())
        return path

    def test_a_zip_with_one_file_also_tells_what_is_inside(self):
        data = b"cartridge " * 5000
        inside = {"content_size": len(data), "content_crc32": f"{zlib.crc32(data):08x}"}
        for label, path in (
                ("one file", self.zip([("Chrono Quest.sfc", data)])),
                ("a TorrentZip comment", self.zip([("Chrono Quest.sfc", data)], comment=b"TORRENTZIPPED-0123ABCD")),
                ("a folder and what macOS leaves", self.zip([("Game/", b""), ("Game/Chrono Quest.sfc", data),
                                                              ("__MACOSX/Game/._Chrono Quest.sfc", b"x"), (".DS_Store", b"x")])),
                ("bytes before the archive", self.zip([("Chrono Quest.sfc", data)], before=b"header" * 50))):
            got = rom_hashes.hash_file(path)
            self.assertEqual(got, {**self.facts(path.read_bytes()), **inside}, label)

    def test_a_zip_that_is_not_one_file_keeps_only_its_own_hashes(self):
        data = b"cartridge"
        whole = self.zip([("a.sfc", data)]).read_bytes()
        bomb = bytearray(whole)
        end = whole.rfind(b"PK\x05\x06")
        bomb[end + 10:end + 12] = b"\xff\xff"  # "65,535 entries"
        big = bytearray(whole)
        big[end + 12:end + 16] = b"\xff\xff\xff\x7f"  # "a 2 GB directory"
        for label, content in (("two files", self.zip([("a.sfc", data), ("b.sfc", data)]).read_bytes()),
                               ("only an empty file", self.zip([("a.sfc", b"")]).read_bytes()),
                               ("nothing", self.zip([]).read_bytes()), ("not a ZIP", b"no archive at all"),
                               ("cut off", whole[:-10]), ("a directory that lies about its length", bytes(bomb)),
                               ("a directory bigger than the file", bytes(big)), ("only an end record", b"PK\x05\x06" + b"\0" * 18)):
            path = self.rom("snes", "x.zip", content)
            self.assertEqual(rom_hashes.hash_file(path), self.facts(content), label)

    def test_a_zip_is_never_unpacked(self):
        path = self.zip([("huge.sfc", b"\0" * 50_000_000)])
        with mock.patch.object(zlib, "decompressobj", side_effect=AssertionError("unpacked")):
            got = rom_hashes.hash_file(path)
        self.assertEqual(got["content_size"], 50_000_000)
        self.assertLess(got["size"], 100_000)

    def test_the_installer_brings_every_module(self):
        script = (HERE / "install.sh").read_text(encoding="utf-8")
        listed = script.split("files=(", 1)[1].split(")", 1)[0].split()
        modules = {p.name for p in HERE.glob("*.py")} - {"test_board_sync.py"}
        self.assertEqual(modules, {name for name in listed if name.endswith(".py")})


class Wrapper(unittest.TestCase):
    """termux-tasker/board-sync with a stub python3 (and timeout) on PATH."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        self.home = root / "home"
        (self.home / ".local/share/esde-sync").mkdir(parents=True)
        (self.home / ".local/share/esde-sync/board_sync.py").write_text("")
        self.bin = root / "bin"
        self.bin.mkdir()
        self.bare = root / "bare"  # no python3, no timeout
        self.bare.mkdir()
        self.stub("python3", '[ -n "${STUB_ARGS:-}" ] && echo "$*"\n'
                             '[ -n "${STUB_OUT:-}" ] && printf "progress\\n%s\\n" "$STUB_OUT"\n'
                             '[ -n "${STUB_RAW:-}" ] && printf "%b\\n" "$STUB_RAW"\n'
                             'exit "${STUB_CODE:-0}"\n')
        self.stub("timeout", 'shift 3\nexec "$@"\n')

    def tearDown(self):
        self._tmp.cleanup()

    def stub(self, name, body):
        path = self.bin / name
        path.write_text("#!/bin/sh\n" + body)
        path.chmod(0o755)

    def run_wrapper(self, path_dir=None, *args, **stub):
        import subprocess
        env = {"HOME": str(self.home), "PATH": str(path_dir or self.bin), **stub}
        done = subprocess.run(["/bin/bash", str(HERE / "termux-tasker" / "board-sync"), *args], env=env,
                              capture_output=True, text=True, timeout=30)
        lines = done.stdout.splitlines()
        return done.returncode, lines[-1] if lines else ""

    def run_wrapper_all(self, *args, **stub):
        """Like run_wrapper, but returns every stdout line."""
        import subprocess
        env = {"HOME": str(self.home), "PATH": str(self.bin), **stub}
        done = subprocess.run(["/bin/bash", str(HERE / "termux-tasker" / "board-sync"), *args], env=env,
                              capture_output=True, text=True, timeout=30)
        return done.returncode, done.stdout.splitlines()

    def test_every_exit_ends_with_one_meaningful_line(self):
        ok = "Synced · 1 updated · queue 0"
        self.assertEqual(self.run_wrapper(None, "sleep", STUB_OUT=ok), (0, ok))
        self.assertEqual(self.run_wrapper(None, STUB_OUT="Sync failed: no network", STUB_CODE="1"),
                         (1, "Sync failed: no network"))
        self.assertEqual(self.run_wrapper(None, STUB_OUT="Sync failed: took too long", STUB_CODE="124"),
                         (124, "Sync failed: took too long"))
        self.assertEqual(self.run_wrapper(None, STUB_CODE="124"), (124, "Sync failed: took over 15 minutes"))
        (self.home / ".local/state/esde-sync").mkdir(parents=True)
        (self.home / ".local/state/esde-sync/pending.json").write_text("{}")
        self.assertEqual(self.run_wrapper(None, STUB_CODE="124"),
                         (124, "Sync failed: took over 15 minutes — kept for next time"))
        self.assertEqual(self.run_wrapper(None, STUB_CODE="137"), (137, "Sync failed: stopped unexpectedly (exit 137)"))
        self.assertEqual(self.run_wrapper(None, STUB_CODE="0"), (1, "Sync failed: stopped unexpectedly (exit 0)"))
        self.assertEqual(self.run_wrapper(self.bare), (127, "Sync failed: stopped unexpectedly (exit 127)"))
        (self.bin / "python3").unlink()
        self.assertEqual(self.run_wrapper(None), (127, "Sync failed: stopped unexpectedly (exit 127)"))

    def test_trigger_and_install_checks(self):
        code, line = self.run_wrapper(None, "sleep", STUB_ARGS="1", STUB_OUT="")
        self.assertEqual(code, 0)
        self.assertTrue(line.endswith("sync --trigger sleep"), line)
        self.assertEqual(self.run_wrapper(None, "oops"), (1, "Sync failed: unknown mode"))
        (self.home / ".local/share/esde-sync/board_sync.py").unlink()
        self.assertEqual(self.run_wrapper(None), (1, "Sync failed: not installed — run install.sh"))
        self.assertEqual(self.run_wrapper(None, "check"), (1, "Check failed: not installed — run install.sh"))

    def test_each_mode_runs_its_command(self):
        for mode, command in (("manual", "sync --trigger manual"), ("full", "sync --trigger manual --full"),
                              ("preview", "sync --trigger manual --dry-run"), ("status", "status"),
                              ("widget", "status --short"), ("check", "doctor")):
            code, lines = self.run_wrapper_all(mode, STUB_ARGS="1")
            self.assertEqual(code, 0, mode)
            self.assertTrue(lines and lines[0].endswith(command), (mode, lines))

    def test_status_and_check_keep_their_lines(self):
        status = "Last run: 21.12.2026 20:55 (sleep) — Synced\nWaiting to resend: nothing"
        self.assertEqual(self.run_wrapper_all("status", STUB_RAW=status),
                         (0, ["Last run: 21.12.2026 20:55 (sleep) — Synced", "Waiting to resend: nothing"]))
        doctor = ("OK    Python 3.14\nNOTE  Play Queue collection not enabled yet\nOK    Card\n"
                  "FIX   Device secret missing: run install.sh\nDoctor: 1 problem(s) to fix")
        self.assertEqual(self.run_wrapper_all("check", STUB_RAW=doctor, STUB_CODE="1"),
                         (1, ["NOTE  Play Queue collection not enabled yet", "FIX   Device secret missing: run install.sh",
                              "Doctor: 1 problem(s) to fix"]))
        self.assertEqual(self.run_wrapper_all("check", STUB_RAW="OK    Python 3.14\nDoctor: all checks passed"),
                         (0, ["Doctor: all checks passed"]))
        self.assertEqual(self.run_wrapper_all("widget", STUB_OUT="21.12.2026 20:55 (screen off) · Synced"),
                         (0, ["21.12.2026 20:55 (screen off) · Synced"]))

    def test_failures_name_the_mode(self):
        self.assertEqual(self.run_wrapper(None, "preview", STUB_CODE="124"), (124, "Preview failed: took over 15 minutes"))
        self.assertEqual(self.run_wrapper(None, "status", STUB_CODE="124"), (124, "Status failed: took over 2 minutes"))
        self.assertEqual(self.run_wrapper(None, "check", STUB_CODE="137"), (137, "Check failed: stopped unexpectedly (exit 137)"))
        (self.home / ".local/state/esde-sync").mkdir(parents=True)
        (self.home / ".local/state/esde-sync/pending.json").write_text("{}")
        self.assertEqual(self.run_wrapper(None, "full", STUB_CODE="124"),
                         (124, "Sync failed: took over 15 minutes — kept for next time"))
        self.assertEqual(self.run_wrapper(None, "widget", STUB_CODE="124"),
                         (124, "Last sync unknown — status failed: took over 2 minutes"))


if __name__ == "__main__":
    unittest.main(verbosity=1)
