# Agent setup: one command for a ready worktree

Every AI session runs in a cloud container, and every piece of work gets its own git
worktree. `scripts/agent-worktree.sh` makes one ready to build and test in seconds
(owner, 03.12.2026: "one pr takes more than an hour.. WHY?").

```sh
/home/user/Project_Daily/scripts/agent-worktree.sh <branch> [base]     # base: main if left out
```

Run it at the start of every piece of work, and again after a container restart (the
test database is down then). It is safe to run again: each step reuses what is already
right and prints what it did.

| Step | What it does |
|---|---|
| Worktree | `/home/user/wt-<short>` on `<branch>`: `claude/charming-newton-yhk8i-item-dropdowns` → `wt-item-dropdowns`. A new branch starts from `origin/<base>` with no upstream (`git push -u origin <branch>` sets it); a branch that exists locally or on origin is checked out as it is. An existing folder is reused only when it is a worktree on that branch. |
| node_modules | A real folder of hard links into one `npm ci` per `package-lock.json`, kept in `~/.cache/lascis-node-modules/<lockfile hash>/`. A new lockfile gets a new store on the first run. |
| Test Postgres | Postgres 16 on port 5460, data in `/var/lib/postgresql/test-5460`: started if it is down, made with `initdb` plus a `cleanup` database if it is missing. |

It ends by printing the line to run the checks with:

```sh
DEPLOY_TEST_DB_URL=postgresql://postgres:x@localhost:5460/cleanup node scripts/run-all-verify.mjs
```

## DEPLOY_TEST_DB_URL

The `verify-db-*` scripts and `verify-deploy-migrations` read `VERIFY_DB_URL`, else
`DEPLOY_TEST_DB_URL`. **Without either they run only their static checks and pass**, so a
green run without the URL has not tested the database. Each script makes its own throwaway
database on that server and drops it, so any database name works in the URL (`cleanup`
locally, `postgres` in the PR check). The server allows local connections without a
password; the `x` is a placeholder. Every Bash call starts a fresh shell, so put the variable
on each command rather than exporting it once.

## Why the node_modules works this way

Measured 03.12.2026 in the cloud container (4 cores):

| Way | Time | Disk |
|---|---|---|
| `npm ci` per worktree, npm cache warm / cold | 25 s / 28 s | ~510 MB each |
| Hard links from the store (this script) | 2–3 s | almost none |

- **Not a symlink to another checkout.** Vite serves nothing outside the project folder, so
  the Inter font answers 403 in the browser harness, and every worktree shares one
  `node_modules/.tmp` (TypeScript's build info) and `node_modules/.vite` (Vite's cache).
- **Not `cp -al` of the main checkout's node_modules.** It had a self-link,
  `node_modules/node_modules` → `node_modules`, made by running
  `ln -s …/node_modules node_modules` a second time in a worktree that already had the link
  (`ln` then puts the new link inside the folder it points to). A copy carries that link,
  Vite resolves a second React through it, and the page stays blank ("Cannot read
  properties of null (reading 'useEffect')"). The copy also hard-links the main checkout's
  TypeScript build info, which `tsc` rewrites in place: on 03.12.2026 one file was shared by
  eleven checkouts. The script removes the self-link when it finds it.
- The store is only ever written by `npm ci`; each worktree gets new folders, so caches
  stay per worktree, and npm's `node_modules/.package-lock.json` is a copy, because npm
  rewrites it in place. Never edit a file inside `node_modules` by hand: the store and
  every worktree share it. `npm ci` or `npm install` in a worktree is safe (npm replaces
  files rather than writing into them).

## The bundle budget outside the PR check

The PR check builds with the deploy's `VITE_*` names and placeholder values (`pr-check.yml`,
"Type-check and build"), so it measures the app that is deployed. The cloud environment sets
`VITE_SUPABASE_URL` and a key, so `npm run build` here bundles the same and
`verify-bundle-budget` judges it as the PR check does. It has no `VITE_GOOGLE_CLIENT_ID`, so
the Google sign-in provider is left out: a build here ran 0.5–0.9 kB a page under the PR
check's on 03.12.2026. For a page within a kB of its budget, add it:

```sh
VITE_GOOGLE_CLIENT_ID=placeholder.apps.googleusercontent.com npm run build
node scripts/verify-bundle-budget.mjs
```

A build without `VITE_SUPABASE_URL` has no Supabase client: `src/integrations/supabase/client.ts`
reduces to a throw and the bundler leaves supabase-js out, about 37 kB of gzip on every page.
The script doesn't judge such a build here and fails it in the PR check. Until 03.12.2026 the
PR check built that way, so its budgets were set against a smaller app than the one deployed.

## A brand-new container

The cloud image already has Node 22, npm, Postgres 16 with its contrib extensions
(`dblink`, `pgcrypto`, `tablefunc`) and `psql`; the session's clone is
`/home/user/Project_Daily`, with no `node_modules`. The script needs nothing else: the first
run makes the store (`npm ci`, about 30 s) and the database cluster (`initdb`, about 10 s).
Elsewhere it stops with the `apt-get install` line for what is missing. The PR check uses
Node 24; nothing in the checks has depended on the difference so far.

For tests the script takes `AGENT_WT_ROOT`, `AGENT_NM_STORE`, `AGENT_PG_BIN`,
`AGENT_PG_DATA` and `AGENT_PG_PORT`, for example a second cluster on port 5461 that leaves
the shared one alone.
