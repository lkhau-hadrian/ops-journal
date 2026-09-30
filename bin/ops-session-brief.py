#!/usr/bin/env python3
"""Turn `ops bind` JSON into a SessionStart additionalContext brief.

Separate from the shell hook on purpose: quoting a script this size inside sh
is how you get a hook that silently prints nothing.
"""
import json
import sys


def main() -> int:
    try:
        d = json.load(sys.stdin)
    except Exception:
        print("{}")
        return 0

    tid = d.get("bound")
    if not tid:
        print("{}")
        return 0

    title = (d.get("title") or "").strip()
    lines = [f"Ops Journal: this terminal is bound to ticket {tid}" + (f" — {title}" if title else "")]
    lines.append(f"(matched: {d.get('why', '?')}; the heartbeat journals this session, so no need to journal as you go)")

    if d.get("where_we_are"):
        lines += ["", "Where we are: " + str(d["where_we_are"])]

    waiting = d.get("waiting_on") or []
    if waiting:
        lines.append("Waiting on you: " + "; ".join(str(w) for w in waiting))

    flags = d.get("open_flags") or []
    if flags:
        texts = [str(f.get("text", f)) if isinstance(f, dict) else str(f) for f in flags[:4]]
        lines.append("Open flags: " + "; ".join(texts))

    prs = d.get("prs") or []
    if prs:
        parts = []
        for p in prs[:6]:
            ci = f" ci:{p['ci']}" if p.get("ci") else ""
            parts.append(f"#{p.get('number')} {p.get('state')}{ci}")
        lines.append("PRs: " + "; ".join(parts))

    journal = d.get("recent_journal") or []
    if journal:
        lines += ["", "Recent journal:"]
        for e in journal[-3:]:
            lines.append(f"- {str(e.get('ts', ''))[:16]} {e.get('headline', '')}")

    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "SessionStart",
            "additionalContext": "\n".join(lines),
        }
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
