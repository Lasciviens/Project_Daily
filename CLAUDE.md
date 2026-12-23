@AGENTS.md

# Claude Code notes

The rules above are shared with Codex; this part is for Claude only. If the import above did not load, read `AGENTS.md` now.

- `.claude/rules/<area>.md` load by themselves when a matching file is read or edited (their `paths:` frontmatter). Keep each one short — rules and their one-line reasons; the long story goes to `docs/features/`.
- The built-in Explore and Plan subagents don't read this file: when briefing a subagent, name the rule and doc files it must follow.
- Every PR gets one `owner-critic` review (`.claude/agents/owner-critic.md`, Sonnet at medium effort) of the whole PR, at the end, before it is reported done — no per-part reviews and no discussion round (`AGENTS.md` → Workflow). Don't widen the scope during review: a finding beyond the ask goes to "To do later".
- Every builder brief ends with the self-check list from `AGENTS.md` → Workflow and states only facts the lead checked in the code.
- Don't narrate routine PR housekeeping (subscriptions, "checking CI", "no comments yet"); speak up when the owner must decide something or something notable happened (merged, a real CI failure, a review comment needing a decision).
- Runs on Claude Code on the web: each session is a fresh container, so anything worth keeping is committed and pushed.
- `.claude/skills/` holds third-party skills (`swiftui-pro`, `apple-design`; sources in `.claude/skills/README.md`). Where one disagrees with `AGENTS.md` or `docs/design/THEME.md` — a 44 pt minimum control, Title Case labels, no in-app theme switch — this repo's rules win.
- **Major upgrades waiting (owner, 26.10.2026: later, one at a time — each is its own project with a plan):** Tailwind CSS 4, TypeScript 7, vite-plugin-pwa 2 (on 23.12.2026, after react-router, es-toolkit, vite and cross-spawn took their patch updates, `npm audit` lists 15 dev-only warnings, none in what the app ships: from eslint's and typescript-eslint's minimatch, which their next majors fix, and from vite-plugin-pwa 1's workbox-build, which vite-plugin-pwa 2 fixes). Don't fold them into other work; mention them when the owner plans new work.
- **Owner step pending — Supabase keys (owner, 26.10.2026: "I'll do it at some point"):** #580 is live and the website uses the publishable key; the owner still has to run checklist rows "Supabase keys 2/3" (test, then disable the legacy keys) and "3/3". Remind the owner when new work is planned; once the owner says the legacy keys are off, open the cleanup PR that removes the fallbacks (`<supabase-keys>` legacy branch, `VITE_SUPABASE_ANON_KEY`).
