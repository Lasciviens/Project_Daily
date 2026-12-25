#!/usr/bin/env python3
"""Sync the handheld's ES-DE library with Lasci's Board.

    board_sync.py sync [--trigger sleep|manual] [--dry-run] [--full]
    board_sync.py status [--short]
    board_sync.py doctor

`sync` prints its progress on stderr and exactly one line on stdout: the short
summary the phone notification shows. Exit code 0 = synced, 1 = failed.

What it does, in order: take the run lock, find the card and read the game
lists, back the game lists up to the internal Saves folder (only when they
changed), resend a batch a failed run left unacknowledged, send new games
(text only) and games whose play statistics, favorite or broken flag changed,
write the board's Play Queue as the ES-DE "Play Queue" collection, report the
run, and last spend up to a minute on the ROM files' hashes. It never uploads an image, never deletes a game, and never writes
any ES-DE file except collections/custom-Play Queue.cfg.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
from datetime import datetime
import os
from pathlib import Path
import signal
import sys
import time
import re
from typing import Callable, List, Mapping, Optional, TextIO, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent))

import backups  # noqa: E402
from board_client import Client, Refused, TooManyRuns, Transport  # noqa: E402
from esde_reader import (MOUNTS_FILE, STORAGE_ROOT, Card, Scan, Stop, collection_enabled, detect_card,  # noqa: E402
                         fingerprint, full_payload, hash_payload, key, read_settings, scan, update_payload)
import health  # noqa: E402
import play_queue  # noqa: E402
import rom_hashes  # noqa: E402
import sync_state as st  # noqa: E402

SCRIPT_VERSION = "2.1.0"
BATCH = 150
TIMEZONE = "Europe/Oslo"
INVENTORY_PAGES = 1000
SUMMARY_LIMIT = 80
STUCK_AFTER = 3  # runs failing on the same pending batch before each one is reported as failed
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")


@dataclass
class Env:
    paths: st.Paths
    environ: Mapping[str, str]
    transport: Optional[Transport] = None
    sleep: Callable[[float], None] = time.sleep
    now: Callable[[], datetime] = lambda: datetime.now().astimezone()
    clock: Callable[[], float] = time.monotonic
    storage_root: Path = STORAGE_ROOT
    mounts: Path = MOUNTS_FILE
    probe: Optional[Callable[[str], bool]] = None
    out: TextIO = sys.stdout
    err: TextIO = sys.stderr


@dataclass
class Options:
    trigger: str = "manual"
    dry_run: bool = False
    full: bool = False
    gamelists: Optional[Path] = None
    roms: Optional[Path] = None
    use_card: bool = False


def iso(moment: datetime) -> str:
    return moment.isoformat(timespec="seconds")


def shown(value: object) -> str:
    """An ISO time as the repo's visible format, DD.MM.YYYY HH:MM."""
    try:
        return datetime.fromisoformat(str(value)).strftime("%d.%m.%Y %H:%M")
    except ValueError:
        return "unknown time"


def clip(text: str, limit: int = SUMMARY_LIMIT) -> str:
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def clean(value):
    """Every text the board receives without control characters (the server refuses them)."""
    if isinstance(value, str):
        return CONTROL.sub("", value)
    if isinstance(value, dict):
        return {clean(k): clean(v) for k, v in value.items()}
    if isinstance(value, list):
        return [clean(v) for v in value]
    return value


@dataclass
class Run:
    env: Env
    options: Options
    started: datetime
    secret: str = ""
    stage: str = "settings"
    created: int = 0
    updated: int = 0
    games_on_card: int = 0
    queue_games: int = 0
    health: dict = field(default_factory=dict)
    lines: List[str] = field(default_factory=list)
    client: Optional[Client] = None
    backed_up: bool = False

    def say(self, text: str) -> None:
        text = st.redact(text, self.secret)
        print(text, file=self.env.err, flush=True)
        self.lines.append(f"{iso(self.env.now())} {text}")


# ─── Steps ───────────────────────────────────────────────────────────────────

def connect(run: Run, required: bool) -> Optional[Client]:
    env = run.env
    run.secret = st.read_secret(env.paths, env.environ)
    if not run.secret and not required:
        return None
    url = st.read_url(env.paths)
    run.client = Client(url, run.secret, env.transport, env.sleep, run.say, env.probe)
    return run.client


def read_card(run: Run) -> Tuple[Card, Scan]:
    run.stage = "card"
    card = detect_card(run.env.storage_root, run.options.gamelists, run.options.roms, run.env.mounts)
    check_folder(run, card)
    result = scan(card)
    run.games_on_card = len(result.games)
    run.health = health.report(result, card)
    skipped = ", ".join(f"{k.replace('_', ' ')} {v}" for k, v in result.counts.items())
    run.say(f"On the card: {len(result.games)} games in {len(result.systems)} systems ({card.esde}; skipped: {skipped})")
    return card, result


def check_folder(run: Run, card: Card) -> None:
    """The ES-DE folder never switches silently (a second card, a card read as internal storage)."""
    remembered = st.load_json(run.env.paths.state("card.json"))
    before = remembered.get("esde") if isinstance(remembered, dict) else None
    accepted = run.options.use_card or run.options.gamelists is not None
    if isinstance(before, str) and before != str(card.esde) and not accepted:
        raise Stop(f"ES-DE folder changed from {before} to {card.esde} — run with --use-card once to accept",
                   "ES-DE folder changed — run with --use-card once to accept")
    if accepted and not run.options.dry_run:
        remember_folder(run, card)


def remember_folder(run: Run, card: Card) -> None:
    st.save_json(run.env.paths.state("card.json"), {"esde": str(card.esde)})


def backup(run: Run, card: Card) -> None:
    run.stage = "backup"
    paths = run.env.paths
    last = st.load_json(paths.state("last-backup.json"))
    digest = last.get("digest") if isinstance(last, dict) else None
    made = backups.make(card.gamelists, paths.backup_dir, digest, run.env.now(), card.collection)
    run.backed_up = made.made
    if made.made:
        st.save_json(paths.state("last-backup.json"), {"digest": made.digest, "file": str(made.path)})
        run.say(f"Game lists backed up: {made.path}")
    else:
        run.say("Game lists unchanged since the last backup.")


def inventory(client: Client) -> Tuple[set, bool]:
    """(system, path) keys of every ES-DE game already on the board, and whether it takes ROM hashes."""
    keys = set()
    for page in range(INVENTORY_PAGES):
        answer = client.call("inventory", {"page": page})
        rows, more = answer.get("variants"), answer.get("more")
        if not isinstance(rows, list) or type(more) is not bool:
            raise Stop("The board sent an incomplete game list.", "incomplete answer from the board", retry=True)
        for row in rows:
            if isinstance(row, dict) and isinstance(row.get("esde_system"), str) and isinstance(row.get("esde_path"), str):
                keys.add(key({"system": row["esde_system"], "path": row["esde_path"]}))
        if not more:
            return keys, answer.get("rom_hashes") is True
    raise Stop("The board's game list is too long.", "board game list too long")


def _send(run: Run, payloads: List[dict], new_keys: List[str], number: int, total: int,
          failed_runs: int = 0) -> None:
    """One batch: saved as pending before it leaves, forgotten once the board confirms it."""
    paths = run.env.paths
    assert run.client is not None
    st.save_json(paths.state("pending.json"), {"url": run.client.base, "games": payloads, "new": new_keys,
                                               "failed_runs": failed_runs})
    run.say(f"Sending batch {number}/{total} ({len(payloads)} games)")
    try:
        answer = run.client.call("import_esde_games", {"timezone": TIMEZONE, "batch": number, "batches": total,
                                                       "games": payloads})
    except Refused:
        st.remove(paths.state("pending.json"))  # the board wrote nothing and would refuse it again
        raise
    counts = {k: answer.get(k) for k in ("created", "updated", "skipped")}
    if (answer.get("received") != len(payloads) or any(type(v) is not int or v < 0 for v in counts.values())
            or counts["created"] + counts["updated"] + counts["skipped"] != len(payloads)):
        raise Stop("The board's answer did not add up.", "board answer did not add up", retry=True)
    run.created += counts["created"]
    run.updated += counts["updated"]


def _fingerprints(run: Run, card: Card) -> dict:
    assert run.client is not None
    context = {"url": run.client.base, "gamelists": str(card.gamelists)}
    state = st.load_json(run.env.paths.state("fingerprints.json"))
    if not isinstance(state, dict) or state.get("context") != context or not isinstance(state.get("games"), dict):
        state = {"context": context, "games": {}}
    return state


def replay_pending(run: Run, card: Card, result: Scan, state: dict) -> None:
    """Resend the batch a failed run left unconfirmed, refreshed with the card's current numbers."""
    run.stage = "pending"
    paths = run.env.paths
    assert run.client is not None
    pending = st.load_json(paths.state("pending.json"))
    if pending is None:
        return
    games, new = (pending.get("games"), pending.get("new")) if isinstance(pending, dict) else (None, None)
    valid = (isinstance(games, list) and 0 < len(games) <= BATCH and isinstance(new, list)
             and pending.get("url") == run.client.base
             and all(isinstance(g, dict) and isinstance(g.get("system"), str) and isinstance(g.get("path"), str)
                     and isinstance(g.get("name"), str) for g in games)
             and len({key(g) for g in games}) == len(games))
    if not valid:
        run.say("Dropped an unreadable pending batch; changed games are found again below.")
        st.remove(paths.state("pending.json"))
        return
    current = {key(g): g for g in result.games}
    payloads, refreshed = [], []
    for game in games:
        now = current.get(key(game))
        if now is None:
            payloads.append(game)
        else:
            payloads.append(full_payload(now) if key(game) in new else update_payload(now))
            refreshed.append(now)
    tries = pending.get("failed_runs")
    tries = tries if type(tries) is int and tries >= 0 else 0
    run.say(f"Resending {len(payloads)} games a failed run left unconfirmed")
    _send(run, payloads, [k for k in new if isinstance(k, str)], 1, 1, tries)
    for game in refreshed:
        state["games"][key(game)] = fingerprint(game)
    st.save_json(paths.state("fingerprints.json"), state)
    st.remove(paths.state("pending.json"))


def plan(run: Run, result: Scan, known: set, state: dict) -> Tuple[List[dict], List[dict]]:
    sent = state["games"]
    new = [g for g in result.games if key(g) not in known]
    changed = [g for g in result.games if key(g) in known
               and (run.options.full or sent.get(key(g)) != fingerprint(g))]
    run.say(f"On the board: {len(result.games) - len(new)}; new: {len(new)}; changed since last sync: {len(changed)}")
    for game in new[:15]:
        run.say(f"  + {game['system']}: {game['name']}")
    if len(new) > 15:
        run.say(f"  … and {len(new) - 15} more")
    return new, changed


def send_games(run: Run, new: List[dict], changed: List[dict], state: dict) -> None:
    run.stage = "send"
    paths = run.env.paths
    work = [(g, True) for g in new] + [(g, False) for g in changed]
    total = (len(work) + BATCH - 1) // BATCH
    for offset in range(0, len(work), BATCH):
        batch = work[offset:offset + BATCH]
        payloads = [full_payload(g) if is_new else update_payload(g) for g, is_new in batch]
        _send(run, payloads, [key(g) for g, is_new in batch if is_new], offset // BATCH + 1, total)
        for game, _ in batch:
            state["games"][key(game)] = fingerprint(game)
        st.save_json(paths.state("fingerprints.json"), state)
        st.remove(paths.state("pending.json"))


def send_hashes(run: Run, card: Card, result: Scan, on_board: set, created: set, takes_hashes: bool) -> None:
    """The ROM files' hashes, once everything else is done and reported.

    It never changes how the run went: whatever fails here is only logged, and
    the next sync goes on from the files already worked out.
    """
    try:
        _send_hashes(run, card, result, on_board, created, takes_hashes)
    except Exception as error:  # noqa: BLE001 — the sync itself went through
        run.say(f"ROM hashes stopped ({getattr(error, 'short', None) or type(error).__name__}); the next sync goes on")
    try:
        write_log(run)
    except OSError:
        pass  # the good run is on record already


def _send_hashes(run: Run, card: Card, result: Scan, on_board: set, created: set, takes_hashes: bool) -> None:
    assert run.client is not None
    known = rom_hashes.Known(run.env.paths, run.client.base)
    for name in created:  # a game the board made just now (again) has none yet
        known.sent.pop(name, None)
    try:
        found = rom_hashes.collect(card, result.games, created, known, run.env.clock)
    finally:
        known.save()
    if found.done or found.left:
        run.say(f"ROM hashes: {found.done} files worked out"
                + (f", {found.left} left for the next syncs" if found.left else ""))
    if not takes_hashes:
        return
    work = []
    cleared = 0
    for game in result.games:
        name = key(game)
        if name not in on_board or name in found.unsure:
            continue
        hashes = found.ready.get(name)
        if hashes is None:
            # The board's hashes are another file's now, and this one has none (too big, empty, unreadable) or waits
            # for its turn: better none than wrong ones.
            if name in known.sent:
                work.append((game, rom_hashes.CLEAR))
                cleared += 1
        elif run.options.full or known.sent.get(name) != rom_hashes.mark(hashes):
            work.append((game, hashes))
    total = (len(work) + BATCH - 1) // BATCH
    for offset in range(0, len(work), BATCH):
        batch = work[offset:offset + BATCH]
        answer = run.client.call("import_esde_games", {
            "timezone": TIMEZONE, "batch": offset // BATCH + 1, "batches": total,
            "games": [hash_payload(game, hashes) for game, hashes in batch]}, attempts=1)
        if answer.get("received") != len(batch):
            raise Stop("The board's answer did not add up.", "board answer did not add up", retry=True)
        for game, hashes in batch:
            if hashes == rom_hashes.CLEAR:
                known.sent.pop(key(game), None)
            else:
                known.sent[key(game)] = rom_hashes.mark(hashes)
        known.save()
    if work:
        run.say(f"ROM hashes sent for {len(work) - cleared} games"
                + (f", cleared for {cleared} whose file changed" if cleared else ""))


def fetch_queue(run: Run, card: Card) -> Tuple[List[str], int]:
    run.stage = "play queue"
    assert run.client is not None
    answer = run.client.call("play_queue")
    entries, left_out = play_queue.lines(answer.get("games"), card.roms)
    run.queue_games = len(entries)
    if left_out:
        run.say(f"Play Queue: {left_out} games left out (not on this card or not an ES-DE game)")
    return entries, left_out


def report(run: Run, status: str, failures_since_last_ok: int, error: Optional[str], attempts: int = 3) -> None:
    assert run.client is not None
    finished = run.env.now()
    body = {"run": {
        "started_at": iso(run.started), "finished_at": iso(max(finished, run.started)),
        "trigger": run.options.trigger, "status": status, "games_on_card": run.games_on_card,
        "created": run.created, "updated": run.updated, "queue_games": run.queue_games,
        "failures_since_last_ok": failures_since_last_ok,
        "error": (clean(error) or "unknown error")[:500] if error is not None or status != "ok" else None,
        "health": run.health,
        "script_version": SCRIPT_VERSION,
    }}
    run.client.call("report_run", clean(body), attempts)


def ok_summary(run: Run) -> str:
    parts = ["Synced"]
    if run.updated:
        parts.append(f"{run.updated} updated")
    if run.created:
        parts.append(f"{run.created} new")
    if not run.updated and not run.created:
        parts.append("no changes")
    parts.append(f"queue {run.queue_games}")
    return clip(" · ".join(parts))


def finish(run: Run, status: str, summary: str, error: Optional[str]) -> None:
    paths = run.env.paths
    st.save_json(paths.state("last-run.json"), {
        "started_at": iso(run.started), "finished_at": iso(run.env.now()), "trigger": run.options.trigger,
        "status": status, "summary": summary, "stage": run.stage, "error": error,
        "games_on_card": run.games_on_card, "created": run.created, "updated": run.updated,
        "queue_games": run.queue_games,
    })
    run.say(f"{run.options.trigger} sync {status}: {summary}")
    write_log(run)


def write_log(run: Run) -> None:
    lines, run.lines = run.lines, []
    for line in lines:
        st.append_log(run.env.paths, line, run.secret)


# ─── Commands ────────────────────────────────────────────────────────────────

def sync(env: Env, options: Options) -> Tuple[int, str]:
    run = Run(env=env, options=options, started=env.now())
    if options.dry_run:
        return dry_run(run)
    try:
        with st.run_lock(env.paths):
            return _sync(run)
    except st.Busy:
        return 0, "Sync skipped: another sync is already running"
    except OSError as error:
        return failed(run, Stop(f"Cannot open the run lock: {error.strerror or type(error).__name__}",
                                "cannot open the run lock"))


def _sync(run: Run) -> Tuple[int, str]:
    paths = run.env.paths
    try:
        connect(run, required=True)
        card, result = read_card(run)
        backup(run, card)
        state = _fingerprints(run, card)
        replay_pending(run, card, result, state)
        run.stage = "inventory"
        assert run.client is not None
        known, takes_hashes = inventory(run.client)
        new, changed = plan(run, result, known, state)
        send_games(run, new, changed, state)
        entries, left_out = fetch_queue(run, card)
        settings = read_settings(card.settings)
        run.health = health.report(result, card, left_out, collection_enabled(settings) if settings else None)
        if play_queue.needs_write(card.collection, entries):
            if not run.backed_up and card.collection.is_file():
                run.say(f"Play Queue file backed up: {backups.make_queue(card.collection, paths.backup_dir, run.env.now())}")
            play_queue.write(card.collection, entries)
            run.say(f"Play Queue collection updated ({len(entries)} games)")
        remember_folder(run, card)
        run.stage = "report"
        try:
            report(run, "ok", st.failures(paths)["count"], None)
        except TooManyRuns as stop:
            return failed(run, stop, "Sync done, but the board refused the run log (too many runs today)")
        except Stop as stop:
            return failed(run, stop, "Synced, but the run log could not be saved")
        st.remove(paths.state("failures.json"))
        summary = ok_summary(run)
        finish(run, "ok", summary, None)
        # From here on the sync is done and on record: a run stopped while it reads ROM files loses nothing.
        created = {key(g) for g in new}
        send_hashes(run, card, result, known | created, created, takes_hashes)
        return 0, summary
    except Stop as stop:
        return failed(run, stop)
    except OSError as error:
        return failed(run, Stop(f"File error during {run.stage}: {error.strerror or type(error).__name__}",
                                f"file error during {run.stage}"))
    except Exception as error:  # a bug must still end in a notification and a recorded failure
        return failed(run, Stop(f"Unexpected {type(error).__name__} during {run.stage}: {error}",
                                f"unexpected error during {run.stage}"))


def _count_stuck(run: Run) -> Tuple[bool, int]:
    """(a batch is still pending, how many runs in a row failed on it including this one)."""
    paths = run.env.paths
    pending = st.load_json(paths.state("pending.json"))
    if not isinstance(pending, dict) or not isinstance(pending.get("games"), list):
        return False, 0
    tries = pending.get("failed_runs")
    tries = tries if type(tries) is int and tries >= 0 else 0
    if run.stage in ("pending", "send"):
        tries += 1
        pending["failed_runs"] = tries
        try:
            st.save_json(paths.state("pending.json"), pending)
        except OSError:
            pass
    return True, tries


def failed(run: Run, stop: Stop, summary: Optional[str] = None) -> Tuple[int, str]:
    paths = run.env.paths
    error = clip(st.redact(f"{run.stage}: {stop}", run.secret), 500)
    try:
        count = st.record_failure(paths, iso(run.env.now()), run.stage, error)
    except OSError:
        count = st.failures(paths)["count"] + 1
    kept, tries = _count_stuck(run)
    stuck = tries >= STUCK_AFTER
    if summary is None:
        if stuck:
            summary = f"Sync failed: {stop.short} — same batch failed {tries} runs in a row"
            error = clip(st.redact(f"{run.stage}: {stop.short} (same batch failed {tries} runs in a row)",
                                   run.secret), 500)
        else:
            summary = f"Sync failed: {stop.short}" + (" — kept for next time" if kept else "")
    summary = clip(st.redact(summary, run.secret))
    # A lasting failure (card missing, data refused) is reported right away, once, so "Last synced"
    # on the board shows it; a passing one (network, timeout) shows up in the next good run's count,
    # unless the same batch keeps failing.
    if (run.client is not None and (not stop.retry or stuck) and stop.short != "device secret refused"
            and run.stage != "report"):
        try:
            report(run, "failed", count, error, attempts=1)
        except Exception as also:  # noqa: BLE001 — the failure itself is what gets shown
            run.say(f"Could not report the failure either: {getattr(also, 'short', type(also).__name__)}")
    run.say(error)
    try:
        finish(run, "failed", summary, error)
    except OSError:
        pass  # the notification still says what happened
    return 1, summary


def dry_run(run: Run) -> Tuple[int, str]:
    """Reads the card and the board; writes nothing anywhere."""
    try:
        client = connect(run, required=False)
        card, result = read_card(run)
        if client is None:
            return 0, clip(f"Dry run · {len(result.games)} games on the card · no secret, card only")
        run.stage = "inventory"
        known, _ = inventory(client)
        state = _fingerprints(run, card)
        new, changed = plan(run, result, known, state)
        entries, _ = fetch_queue(run, card)
        return 0, clip(f"Dry run · {len(changed)} to update · {len(new)} new · queue {len(entries)} · nothing written")
    except Stop as stop:
        return 1, clip(st.redact(f"Dry run failed: {stop.short}", run.secret))
    except OSError as error:
        return 1, clip(f"Dry run failed: file error during {run.stage} ({error.strerror or type(error).__name__})")


TRIGGER_WORDS = {"sleep": "screen off", "manual": "by hand"}
WIDGET_LIMIT = 160


def widget_line(last: object) -> str:
    """The home-screen widget's one line: when the last sync ran and how it went.

    It goes into the widget's JSON layout as plain text, so it never holds a
    double quote, a backslash, a line break or any other control character.
    """
    if not isinstance(last, dict):
        return "No sync yet"
    trigger = TRIGGER_WORDS.get(str(last.get("trigger")), "sync")
    text = f"{shown(last.get('finished_at'))} ({trigger}) · {last.get('summary') or 'no summary'}"
    text = " ".join(CONTROL.sub(" ", text).replace('"', "'").replace("\\", "/").split())
    return clip(text, WIDGET_LIMIT)


def status(env: Env, short: bool = False) -> int:
    paths, out = env.paths, env.out
    last = st.load_json(paths.state("last-run.json"))
    if short:
        print(widget_line(last), file=out)
        return 0
    if isinstance(last, dict):
        print(f"Last run: {shown(last.get('finished_at'))} ({last.get('trigger')}) — {last.get('summary')}", file=out)
    else:
        print("Last run: none yet", file=out)
    pending = st.load_json(paths.state("pending.json"))
    games = pending.get("games") if isinstance(pending, dict) else None
    print(f"Waiting to resend: {len(games)} games" if isinstance(games, list) else "Waiting to resend: nothing",
          file=out)
    fails = st.failures(paths)
    if fails["count"]:
        latest = fails["recent"][-1] if fails["recent"] else {}
        print(f"Failed runs since the last good one: {fails['count']} (latest {shown(latest.get('time'))}, "
              f"{latest.get('stage')}: {latest.get('error')})", file=out)
    else:
        print("Failed runs since the last good one: 0", file=out)
    newest = backups.existing(paths.backup_dir)
    print(f"Newest backup: {newest[-1] if newest else 'none'} ({len(newest)} kept)", file=out)
    return 0


def doctor(env: Env, options: Options) -> int:
    out, paths = env.out, env.paths
    problems = 0

    def check(ok: bool, good: str, bad: str, note_only: bool = False) -> None:
        nonlocal problems
        if ok:
            print(f"OK    {good}", file=out)
        else:
            print(f"{'NOTE' if note_only else 'FIX '}  {bad}", file=out)
            problems += 0 if note_only else 1

    check(sys.version_info >= (3, 9), f"Python {sys.version.split()[0]}", "Python 3.9 or newer is needed: pkg install python")
    internal = env.storage_root / "emulated" / "0"
    try:
        os.listdir(internal)
        storage = True
    except OSError:
        storage = False
    check(storage, "Storage permission granted", "No storage permission: run termux-setup-storage")
    card = None
    try:
        card = detect_card(env.storage_root, options.gamelists, options.roms, env.mounts)
        result = scan(card)
        check(True, f"Card: {card.esde} ({len(result.games)} games, ROMs from {card.roms_from})", "")
        remembered = st.load_json(paths.state("card.json"))
        before = remembered.get("esde") if isinstance(remembered, dict) else None
        check(before in (None, str(card.esde)), "Same ES-DE folder as the last good sync",
              f"ES-DE folder changed from {before} to {card.esde}: run sync --use-card once to accept")
    except (Stop, OSError) as error:
        check(False, "", f"Card: {getattr(error, 'short', None) or error}")
    try:
        url = st.read_url(paths)
        check(True, f"Board address: {url}", "")
    except Stop as error:
        check(False, "", error.short)
    try:
        secret = st.read_secret(paths, env.environ)
        check(bool(secret), "Device secret is set and private", "Device secret missing: run install.sh")
    except Stop as error:
        check(False, "", error.short)
    probe = paths.backup_dir
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    check(os.access(probe, os.W_OK), f"Backups go to {paths.backup_dir}", f"Cannot write backups to {paths.backup_dir}")
    if card is not None:
        folder = card.collection.parent if card.collection.parent.is_dir() else card.esde
        check(os.access(folder, os.W_OK), f"Can write the Play Queue to {folder}",
              f"Cannot write to {folder}: give Termux 'All files access' in Android's app settings")
        try:
            settings = read_settings(card.settings) or {}
        except Stop:
            settings = {}
        saving = settings.get("SaveGamelistsMode", "always")
        check(saving == "always", "ES-DE saves play statistics right away",
              f"ES-DE saves its game lists '{saving}', so a sync may miss the latest play time: "
              "set ES-DE's Other settings → Save metadata to Always", note_only=True)
        enabled = collection_enabled(settings)
        check(enabled, "ES-DE shows the Play Queue collection",
              "Play Queue collection not enabled yet: after the first sync, turn it on in ES-DE "
              "(Game collection settings → Custom game collections)", note_only=True)
    tasker = paths.tasker_script
    check(tasker.is_file() and os.access(tasker, os.X_OK), f"Tasker script installed: {tasker}",
          f"Tasker script missing: run install.sh ({tasker})")
    print("Doctor: all checks passed" if not problems else f"Doctor: {problems} problem(s) to fix", file=out)
    return 0 if not problems else 1


def card_folder(env: Env, options: Options) -> int:
    """Prints the detected ES-DE folder (install.sh keeps its SD copy there)."""
    try:
        card = detect_card(env.storage_root, options.gamelists, options.roms, env.mounts)
    except Stop as error:
        print(error.short, file=env.err)
        return 1
    print(card.esde, file=env.out)
    return 0


def parse(argv: Optional[List[str]]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="board_sync.py", description="Sync ES-DE with Lasci's Board.")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, text in (("sync", "Sync now"), ("status", "Show the last run"), ("doctor", "Check the setup"),
                       ("card", "Print the ES-DE folder")):
        command = commands.add_parser(name, help=text)
        if name in ("sync", "doctor", "card"):
            command.add_argument("--gamelists", type=Path, help="The live ES-DE/gamelists folder")
            command.add_argument("--roms", type=Path, help="The ROM root (default: ES-DE's setting, else ROMs next to ES-DE)")
        if name in ("sync", "status", "doctor"):
            command.add_argument("--backup-dir", type=Path, help="Where game-list backups go")
        if name == "status":
            command.add_argument("--short", action="store_true", help="One line for the home-screen widget")
        if name == "sync":
            command.add_argument("--trigger", choices=("sleep", "manual"), default="manual")
            command.add_argument("--dry-run", action="store_true", help="Read only: no backup, no writes anywhere")
            command.add_argument("--full", action="store_true", help="Send every known game, not only changed ones")
            command.add_argument("--use-card", action="store_true",
                                 help="Accept a different ES-DE folder than the last good sync used")
    return parser.parse_args(argv)


def _stop_on_term(signum, frame) -> None:
    raise Stop("The sync took too long and was stopped.", "took too long", retry=True)


def main(argv: Optional[List[str]] = None, env: Optional[Env] = None) -> int:
    args = parse(argv)
    if env is None:
        signal.signal(signal.SIGTERM, _stop_on_term)
        for stream in (sys.stdout, sys.stderr):
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        env = Env(paths=st.Paths.from_env(os.environ), environ=os.environ)
    if getattr(args, "backup_dir", None):
        env.paths = st.Paths(home=env.paths.home, backup_dir=args.backup_dir)
    options = Options(trigger=getattr(args, "trigger", "manual"), dry_run=getattr(args, "dry_run", False),
                      full=getattr(args, "full", False), gamelists=getattr(args, "gamelists", None),
                      use_card=getattr(args, "use_card", False),
                      roms=getattr(args, "roms", None))
    if args.command == "status":
        return status(env, short=args.short)
    if args.command == "doctor":
        return doctor(env, options)
    if args.command == "card":
        return card_folder(env, options)
    code, summary = sync(env, options)
    print(summary, file=env.out, flush=True)
    return code


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("Sync stopped — running it again is safe", flush=True)
        raise SystemExit(130)
