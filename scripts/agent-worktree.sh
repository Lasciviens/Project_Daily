#!/usr/bin/env bash
# One command for a ready worktree (docs/agent-setup.md):
#
#   scripts/agent-worktree.sh <branch> [base]
#
# 1. /home/user/wt-<short> on <branch>, made from origin/<base> (default main), or reused;
# 2. its own node_modules: hard links into a store made once per package-lock.json by `npm ci`;
# 3. the test Postgres 16 on port 5460 running (made with initdb when missing), and the
#    DEPLOY_TEST_DB_URL the verify-db-* scripts read.
# Safe to run again: each step reuses what is already right and says so.
#
# Overrides (for tests): AGENT_WT_ROOT, AGENT_NM_STORE, AGENT_PG_BIN, AGENT_PG_DATA, AGENT_PG_PORT.
set -euo pipefail

if [ $# -lt 1 ] || [ $# -gt 2 ] || [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
fi
branch=$1
base=${2:-main}
started=$(date +%s)

step_start=0
step() { step_start=$(date +%s); printf '\n== %s\n' "$*"; }
done_step() { printf '   (%ss)\n' "$(( $(date +%s) - step_start ))"; }
say() { printf '   %s\n' "$*"; }
die() { printf 'agent-worktree: %s\n' "$*" >&2; exit 1; }

git check-ref-format --branch "$branch" >/dev/null 2>&1 || die "not a valid branch name: $branch"
git check-ref-format --branch "$base" >/dev/null 2>&1 || die "not a valid base branch name: $base"

# The main checkout is the one that holds .git; worktrees go next to it.
main=$(dirname "$(git -C "$(dirname "$0")" rev-parse --path-format=absolute --git-common-dir)")
wt_root=${AGENT_WT_ROOT:-$(dirname "$main")}
# claude/<adjective>-<name>-<5 chars>-<topic> → wt-<topic>; anything else → wt-<last path part>
short=${branch##*/}
if [[ $branch == claude/* && $short =~ ^[a-z]+-[a-z]+-[a-z0-9]{5}-(.+)$ ]]; then short=${BASH_REMATCH[1]}; fi
wt="$wt_root/wt-$short"

# ── 1. The worktree ──────────────────────────────────────────────────────────
step "worktree $wt ($branch)"
git -C "$main" fetch --quiet origin "+refs/heads/$base:refs/remotes/origin/$base" || die "could not fetch origin/$base"
remote_branch=0
if git -C "$main" fetch --quiet origin "+refs/heads/$branch:refs/remotes/origin/$branch" 2>/dev/null; then remote_branch=1; fi

if [ -e "$wt" ]; then
  [ "$(git -C "$wt" rev-parse --show-toplevel 2>/dev/null)" = "$wt" ] || die "$wt exists but is not a git worktree; move it away first"
  on=$(git -C "$wt" symbolic-ref --quiet --short HEAD || echo '(detached)')
  [ "$on" = "$branch" ] || die "$wt is on $on, not $branch"
  say "reused (on $branch, $(git -C "$wt" rev-list --count "HEAD..origin/$base") commits behind origin/$base)"
else
  git -C "$main" worktree prune
  if git -C "$main" show-ref --verify --quiet "refs/heads/$branch"; then
    git -C "$main" worktree add --quiet "$wt" "$branch"
    say "made from the local branch $branch"
  elif [ $remote_branch = 1 ]; then
    git -C "$main" worktree add --quiet --track -b "$branch" "$wt" "origin/$branch"
    say "made from origin/$branch"
  else
    git -C "$main" worktree add --quiet --no-track -b "$branch" "$wt" "origin/$base"
    say "made: new branch $branch from origin/$base (git push -u origin $branch sets its upstream)"
  fi
fi
done_step

# ── 2. node_modules ──────────────────────────────────────────────────────────
# Each worktree gets a REAL folder (Vite serves nothing outside the project, so a
# symlink loses the font) of hard links into one `npm ci` per lockfile: 2-3 s and
# almost no disk, where npm ci per worktree takes ~25 s and ~510 MB. Directories
# are new per worktree, so caches tools write (node_modules/.tmp tsbuildinfo,
# node_modules/.vite) stay per worktree; npm's own .package-lock.json is a copy,
# because npm rewrites it in place.
step "node_modules"
command -v npm >/dev/null || die "npm is not installed"
key=$(sha256sum "$wt/package-lock.json" | cut -c1-16)
store_root=${AGENT_NM_STORE:-$HOME/.cache/lascis-node-modules}
store="$store_root/$key"
nm="$wt/node_modules"
mkdir -p "$store_root"
(
  flock 9
  if [ ! -f "$store/.ready" ]; then
    say "npm ci into the store $store (once per package-lock.json)"
    rm -rf "$store"
    mkdir -p "$store"
    cp "$wt/package.json" "$wt/package-lock.json" "$store/"
    [ -f "$wt/.npmrc" ] && cp "$wt/.npmrc" "$store/"
    (cd "$store" && npm ci --prefer-offline --no-audit --no-fund --loglevel=error) || { rm -rf "$store"; exit 1; }
    touch "$store/.ready"
  fi
) 9>"$store_root/.lock" || die "npm ci failed"

if [ -L "$nm" ]; then
  rm "$nm"
  say "removed the symlinked node_modules"
fi
if [ -d "$nm" ] && [ "$(cat "$nm/.agent-worktree-store" 2>/dev/null)" = "$key" ]; then
  say "reused (made from this package-lock.json)"
else
  if [ -d "$nm" ]; then
    rm -rf "$nm"
    say "replaced a node_modules made from another lockfile or by hand"
  fi
  cp -al "$store/node_modules" "$nm"
  rm "$nm/.package-lock.json" && cp "$store/node_modules/.package-lock.json" "$nm/"
  echo "$key" > "$nm/.agent-worktree-store"
  say "hard-linked from the store"
fi
react=$(cd "$wt" && node -p "require.resolve('react/package.json')")
[ "$react" = "$nm/react/package.json" ] || die "react resolves to $react, not this worktree's node_modules"
# A self-link (node_modules/node_modules → node_modules, left by `ln -s` run twice) makes
# a copy of the main checkout's node_modules load two Reacts; it is never needed.
if [ -L "$main/node_modules/node_modules" ]; then
  rm "$main/node_modules/node_modules"
  say "removed the self-link $main/node_modules/node_modules"
fi
done_step

# ── 3. The test Postgres ─────────────────────────────────────────────────────
pg_bin=${AGENT_PG_BIN:-/usr/lib/postgresql/16/bin}
pg_data=${AGENT_PG_DATA:-/var/lib/postgresql/test-5460}
pg_port=${AGENT_PG_PORT:-5460}
db_url="postgresql://postgres:x@localhost:$pg_port/cleanup"
step "test Postgres 16 on port $pg_port ($pg_data)"
[ -x "$pg_bin/pg_ctl" ] || die "no Postgres 16 in $pg_bin: apt-get install -y postgresql-16 postgresql-contrib-16"
as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
ready() { "$pg_bin/pg_isready" -q -h localhost -p "$pg_port"; }

if ready; then
  say "already running"
else
  if [ "$(id -u)" = 0 ]; then
    # /run is empty after a container restart: the socket's folder must be made again.
    mkdir -p /var/run/postgresql && chown postgres:postgres /var/run/postgresql
  fi
  if [ ! -f "$pg_data/PG_VERSION" ]; then
    # Only the data folder changes owner, never a parent such as /home/user.
    mkdir -p "$pg_data"
    if [ "$(id -u)" = 0 ]; then chown postgres:postgres "$pg_data"; fi
    as_pg "$pg_bin/initdb" -D "$pg_data" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
    say "made a new cluster with initdb"
  fi
  # A postmaster.pid left by a restart is handled by pg_ctl itself (tested 03.12.2026).
  # The log sits next to the data folder (test-5460.log) where postgres may write, else inside it.
  pg_log="$pg_data.log"
  as_pg test -w "$(dirname "$pg_data")" || pg_log="$pg_data/server.log"
  as_pg "$pg_bin/pg_ctl" -D "$pg_data" -o "-p $pg_port" -l "$pg_log" -w -t 30 start >/dev/null 2>&1 \
    || die "Postgres did not start; see $pg_log"
  say "started"
fi
psql_pg() { psql "postgresql://postgres@localhost:$pg_port/postgres" -v ON_ERROR_STOP=1 -tAq "$@"; }
if [ "$(psql_pg -c "select 1 from pg_database where datname = 'cleanup'")" != 1 ]; then
  psql_pg -c 'create database cleanup' >/dev/null
  say "made the database cleanup"
fi
missing=$(psql_pg -c "select string_agg(n, ', ') from unnest(array['dblink','pgcrypto','tablefunc']) n
  where n not in (select name from pg_available_extensions)")
[ -z "$missing" ] || say "warning: extensions the scenarios use are missing ($missing): apt-get install -y postgresql-contrib-16"
psql "$db_url" -tAqc 'select 1' >/dev/null || die "cannot connect to $db_url"
done_step

# ── Summary ──────────────────────────────────────────────────────────────────
cat <<EOF

Ready in $(( $(date +%s) - started ))s. Every Bash call starts fresh, so put the URL on each command that needs it:

  cd $wt
  DEPLOY_TEST_DB_URL=$db_url node scripts/run-all-verify.mjs
EOF
if [ -n "${VITE_SUPABASE_URL:-}" ]; then
  cat <<'EOF'

Note: VITE_SUPABASE_URL is set here, so `npm run build` bundles supabase-js, which the PR
check's build (no VITE_* values) leaves out: verify-bundle-budget judges this build without
supabase-js's chunks (an estimate of CI's numbers) and prints the command for the exact ones.
EOF
fi
