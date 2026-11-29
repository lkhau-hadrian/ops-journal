# Mission Control — read this first

You are in the Mission Control repo (GitHub: ops-journal). It is a local, no-database app plus four Claude Code skills that track terminal work per ticket, harvest the Claude transcript and git, and write a field journal while the user works. Everything lives in `~/.ops/` (JSON) and in this repo. See `README.md` for the full model.

## Two-terminal setup (the way it is meant to run)

- **Terminal A: the app + heartbeat.** From this repo: `npm run up`. That starts the Next.js app on http://localhost:3002 and the heartbeat loop (every 10 minutes it reads the transcript and repo of every running ticket and asks `claude -p` for one journal entry). Leave it running.
- **Terminal B: the work.** Any Claude Code session in any repo. The user says "create ticket …", "start ticket 049", "stop ticket", "close ticket 049". Those are the skills `ticket-create`, `ticket-start`, `ticket-stop`, `ticket-close`, installed into `~/.claude/skills/` by `./install.sh`. They call the `ops` CLI, which `install.sh` links into `~/.local/bin`.

The user watches the app while working. Journal entries, the changelog, tokens, and the timeline fill in by themselves.

## First run on a new machine

1. `npm install`
2. `./install.sh` (links `ops` and the four skills, creates `~/.ops`, runs `ops doctor`)
3. `npm run up` in Terminal A
4. In Terminal B: `ops project create <name> --repo <absolute path>` for each repo you work in, then "create ticket …".

If `ops doctor` reports a missing tool, fix that first: Node ≥ 22.6, git, `gh auth login`, and the `claude` CLI on PATH. `~/.local/bin` must be on PATH for `ops` to resolve from a skill.

## When the user asks you to "start working on this project"

1. Run `ops doctor` and `ops list`. Report what is running and what is open.
2. Confirm Terminal A is up (`curl -s localhost:3002/api/state`). If not, tell the user to run `npm run up` in a second terminal. Do not start it from this session.
3. Ask which ticket, or create one from what they describe. Then `ops start <id>` and read the context it prints back.

## Rules that hold in this repo

- Never `git commit` unless the user says so. The user reviews every diff in GitHub Desktop first.
- The live app on :3010 updates only on Lannon's word. Never `launchctl kickstart` it after a merge: restart only the heartbeat (`com.opsjournal.mc-v2-heartbeat`). He updates from the header's chip; `ops app update` runs only when he asks, and from a seat (`OPS_SEAT`, `OPS_ROLE`, `OPS_WORKER`) it needs `--because "<his words>"`.
- Facts come from git, gh, and transcripts. The model writes narrative only (journal entries, where-we-are, glossary proposals).
- Client components must not import `src/lib/store.ts`, `harvest.ts`, or `repo.ts` (they use `node:fs`); pure helpers live in `src/lib/loop.ts` and `format.ts`.
- `node:sqlite` and other node modules only in route handlers and server files.
- Storage stays local. No cloud database, no personal data in the repo. `~/.ops/` is gitignored and machine-local.
- Design is "Console": persistent graphite sidebar, white workspace, 1px rules, system fonts, no radii. Keep it.

## Layout

```
src/lib/types.ts      data model            src/cli/ops.ts         the `ops` command
src/lib/store.ts      JSON store (~/.ops)   src/cli/heartbeat.ts   the outside reader
src/lib/harvest.ts    transcript + git      src/app, src/components  Next.js UI
src/lib/repo.ts       commits/PRs/CI → changelog, flags
src/lib/loop.ts       derived loop step (client-safe)
skills/               ticket-create, ticket-start, ticket-stop, ticket-close
install.sh            links CLI + skills, runs doctor
scripts/up.sh         app + heartbeat together
src/lib/pm, src/components/pm, src/app/api/pm   legal project → Gantt tab: 1:1 TypeScript port of LITT /pm
                      (Hadrian-MTV/litt @ 19d4b1c), talks to Jira directly with ~/.ops/jira.token.
                      npm test = unit; npm run test:e2e = LITT's Playwright suite (see playwright.config.ts)
agents/task-lead.md   the task lead's standing instructions (was manager.md): every task lead reads this
                      file when it opens; agents/project-manager.md is the project manager's. Lannon's playbook (rules he adds) is ~/.ops/playbook.json, `ops rule add|list|rm`.
v2/                   Mission Control V2 (gh#69), its own Next app on :3010 (cd v2 && npm run dev).
                      Home = Legal Gantt, a tab per department, /t/<dept>/<KEY> = one ticket's life cycle.
                      Reuses src/lib and src/components/pm through @/ (repo root is its Turbopack root).
v2/src/lib/blueprint.ts  the blueprint look (gh#272): every diagram's and Workshop's bp-* styles, built once;
                      components/blueprint.tsx has the shared SVG defs. Use these, never a diagram's own styles.
```
