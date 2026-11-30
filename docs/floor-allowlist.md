# The floor allow-list (gh#419, FLOOR-16)

Lannon works through his project manager's chat. Every Needs you action has one `ops floor`
command the PM runs on his quoted words. This page lists those commands, so he can decide which
ones a PM session may run in auto mode without a permission prompt. That decision is his (**D1**).

**Nothing here is allowed yet.** Mission Control never changes Claude Code's permission settings.
If Lannon wants some of these allowed, he adds the lines himself (in `~/.claude/settings.json`
under `permissions.allow`, or through `/permissions`). Until he does, each one prompts as it does
today.

## What every one of them does

- **Refuses without his words.** `--because "<his words, quoted>"` is required. A missing, empty
  or placeholder value (`"<his words>"`) is refused, and nothing is read, changed or logged.
- **Only his project manager, a director or the VP.** Their role is read from the launch env.
  For a seat started before roles were in the env, it comes from the seat record bound to its
  ticket (`chain:pm:ENTAPPS-292`). It never comes from a flag. A Builder, Reviewer, Planner or
  worker seat is always refused. A PM is refused outside its own project.
- **Logs his words** as one line in the ticket's decision log (`ops decisions <KEY>`), with the
  seat they went to.
- **Carries the action into the seat** it is for, through the same code his buttons use.
- **Confirms the seat acted** before saying done. It reads back the plan file, the question,
  the screen, GitHub, Jira, the doc or the playbook. Until then it answers `ok: false` with exit
  code 1, and the PM looks again before telling him it's done.

## The commands

| Command | Can do | Can't do |
|---|---|---|
| `ops floor show <seat>` | Read only: print the menu (`menuOn`) or permission dialog (`dialogOn`: its tool, command and options) a seat is stopped at, word for word, and whether it's on Needs you yet. Needs no `--because`. | Press anything, or change anything. |
| `ops floor approve plan <KEY> --revision <n>` | Approve exactly revision *n* of a proposed plan, as his Approve button does: the Planner retires, the first steps start, and the Target dates go on Jira. | Approve any other revision, or a plan that's not proposed or has a must-ask open. A PM can't approve outside its project. |
| `ops floor approve roadmap <EPIC> --revision <n>` | Approve exactly roadmap revision *n* and write its dates to Jira, as his button does. | Approve another revision, or touch Due dates. |
| `ops floor approve northstar <EPIC> --revision <n>` | Approve exactly north star version *n*. | Approve another version, or Mission Control's blueprint. |
| `ops floor answer <q_id> <letter\|his words>` | Answer an open question a seat filed, in that seat's window (the same `ops agent tell` / `ops plan tell` the Needs you buttons run). | Answer a question that's already settled or defaulted, or one it can't find. |
| `ops floor answer menu:<seat> <n>` | Pick option *n* (or the option's own words) on a menu a seat's screen shows. The screen is read by FLOOR-9's `menuOn` (`src/lib/choice.ts`). When the menu is already a Needs you row, the pick goes through that row's own `choose`; otherwise it presses `keysFor`'s one option's keys. | Pick a word that matches no option, answer a pick-several menu or a "Type something" row, or press anything if the pane has moved on from the menu he answered. |
| `ops floor permit <seat> once\|always\|no [--dialog "<its words>"]` | Answer a permission dialog a seat is stopped at (FLOOR-14), with his explicit choice only, through the Needs you row the beat filed and `permit()` in `src/lib/permission.ts`, exactly as his click on that row. `dialogOn` reads the dialog. **once** allows it this time. **always** allows it and puts the command on his allow-list for that role, as a proposal; no setting is written. **no** presses Esc and tells the seat not to run it. | Choose without being told: there is no default and no auto. It's refused when his quoted words don't say the same choice, when the dialog on screen isn't the one he answered (`--dialog`), when the beat hasn't filed the dialog yet, when `permit()` finds the pane has moved on, and for **always** on a command the allow-list can't hold (a compound line, or anything not `ops`, `gh` or `git`). |
| `ops floor merge <owner/repo>#<n>` | Squash-merge a PR at its current head, once GitHub reads it clean: checks green, mergeable, no open threads, no changes asked. Then tell the ticket's task lead. | Merge on a repo whose merges are his (`~/.ops/merge-is-his.json`, and Mission Control's own repo), merge a PR that's not clean, or merge if anything was pushed since it was read. The post-merge checks stay FLOOR-13's. |
| `ops floor done <SUB-TASK>` | Move a sub-task to Done through the tracker the Gantt reads (`ops jira move`'s path). | Move a sub-task with no delivery report saying it shipped, a ticket that's not a sub-task, or one outside its project. |
| `ops floor append <dept> --chapter … --title … --html\|--body <file>` | Add a page to a department's running doc, checked as `ops doc append` checks it. | Start a new doc, or change or remove an existing section (that stays `ops doc edit`). |
| `ops floor rule ["<rule>"] [--why …] [--scope all\|<project>]` | Add one playbook rule. With no rule text, his words are the rule, as he said them. | Remove a rule. |
| `ops floor fold <id> <id>… --into "<rule>" [--scope …]` | Replace two or more playbook rules with the one rule they become. The new rule goes in first, then the old ones are removed. | Fold rules that don't exist, or rules of different scopes without `--scope`. |

## If he chooses to allow them

One line per command, so he can allow some and not others:

```
Bash(ops floor show:*)
Bash(ops floor approve:*)
Bash(ops floor answer:*)
Bash(ops floor permit:*)
Bash(ops floor merge:*)
Bash(ops floor done:*)
Bash(ops floor append:*)
Bash(ops floor rule:*)
Bash(ops floor fold:*)
```

`Bash(ops floor:*)` would allow all of them at once, including any added later. The lines above
keep each one his choice.

The jobs agents do for themselves, like a task lead reading `ops inbox` or closing its own
windows, aren't on this page. They're FLOOR-14's proposed allow-list, which is also his to accept.
