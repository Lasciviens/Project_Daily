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

    def __init__(self, page_size: int = 500):
        self.variants = {}
        self.queue = []
        self.runs = []
        self.calls = []
        self.imports = []
        self.script = {}
        self.page_size = page_size

    def __call__(self, url, body, headers, timeout):
        assert url == f"{URL}/functions/v1/esde-sync", url
        assert headers["x-esde-secret"] == SECRET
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
        return {"status": "ok", "variants": part, "more": (page + 1) * self.page_size < len(rows)}

    def import_esde_games(self, request):
        assert request["timezone"] == "Europe/Oslo"
        games = request["games"]
        assert 0 < len(games) <= 150
        self.imports.append(games)
        created = updated = 0
        for game in games:
            identity = (game["system"], game["path"])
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
        self.out, self.err = io.StringIO(), io.StringIO()
        self.env = board_sync.Env(paths=self.paths, environ={}, transport=self.board, sleep=self.sleeps.append,
                                  now=Clock(), storage_root=self.storage, out=self.out, err=self.err)

    def tearDown(self):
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
        self.assertEqual(result.counts, {"sidecars": 1, "addons": 1, "missing_roms": 1, "hidden": 1})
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
        self.assertEqual(report["skipped"], {"sidecars": 1, "addons": 1, "missing_roms": 1, "hidden": 1})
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
        self.assertNotIn("Chrono Quest", [g["name"] for b in self.board.imports[4:] for g in b])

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
        self.assertEqual(self.sync(), (1, "Sync failed: server error 502 — kept for next time"))
        self.board.script["inventory"] = [(404, {})]
        self.assertEqual(self.sync(), (1, "Sync failed: board answered HTTP 404"))
        self.board.script["inventory"] = [(200, {"status": "error"})] * 3
        self.assertEqual(self.sync(), (1, "Sync failed: unreadable answer — kept for next time"))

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


if __name__ == "__main__":
    unittest.main(verbosity=1)
