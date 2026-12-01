"use client";
// The one bar across V2: brand, one department switcher, the org views and the bell. The
// departments are the board's (read by the layout): a ticket tagged for a new department
// gives it a row in the switcher, so the bar stays the same width however many there are.
// When main is ahead of the version serving, "New version ready · Update" sits beside the bell (gh#189),
// and "3 to approve" always does: what waits on his word, opening /approve (gh#404).
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dept } from "@v2/lib/depts";
import { chipOf, isStale, setPageStale, type AppStatus } from "@v2/lib/app-version";
import { reloadKeepingView, restoreScroll } from "@v2/lib/view-keep";
import { useApprovals } from "./approve-list";
import { Bell } from "./bell";

const hrefOf = (id: string) => (id === "legal" ? "/" : `/d/${id}`);

export function Nav({ depts }: { depts: Dept[] }) {
  const path = usePathname();
  const on = (id: string) => (id === "legal" ? path === "/" || path.startsWith("/d/legal") || path.startsWith("/t/legal") : path.startsWith(`/d/${id}`) || path.startsWith(`/t/${id}`));
  const current = depts.find((d) => on(d.id)) ?? null;
  return (
    <header className="v2-nav">
      <Link href="/" className="v2-brand"><span className="v2-mark">MC</span>Mission Control <small>V2</small></Link>
      <DeptSwitcher depts={depts} current={current} />
      <Link href="/flow" className={`v2-org${path.startsWith("/flow") ? " on" : ""}`}>Flow map</Link>
      <Link href="/org" className={`v2-org v2-org-2${path.startsWith("/org") ? " on" : ""}`}>Control room</Link>
      <Link href="/chain" className={`v2-org v2-org-2${path.startsWith("/chain") ? " on" : ""}`} title="The reporting chain: VP → director → project manager → task lead, the same seven sections at each">Reports</Link>
      <Link href="/prs" className={`v2-org v2-org-2${path.startsWith("/prs") ? " on" : ""}`}>PRs</Link>
      <Link href="/docs" className={`v2-org v2-org-2${path.startsWith("/docs") ? " on" : ""}`}>Docs</Link>
      <UpdateChip />
      <ApproveCount on={path.startsWith("/approve")} />
      <Bell />
    </header>
  );
}

// The department you're in, and a menu of the rest: type to narrow it, arrows and Enter to
// go, Esc or a click outside to close. "Soon" departments show but can't be picked.
function DeptSwitcher({ depts, current }: { depts: Dept[]; current: Dept | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? depts.filter((d) => d.name.toLowerCase().includes(t) || d.id.includes(t)) : depts;
  }, [depts, q]);
  const pickable = shown.filter((d) => d.source);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const toggle = () => { setOpen((o) => !o); setQ(""); setAt(Math.max(0, depts.filter((d) => d.source).findIndex((d) => d.id === current?.id))); };
  const go = (d: Dept) => { setOpen(false); router.push(hrefOf(d.id)); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); button.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, pickable.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && pickable[at]) { e.preventDefault(); go(pickable[at]); }
  };

  return (
    <div className="v2-dept" ref={box} onKeyDown={open ? onKey : undefined}>
      <button ref={button} type="button" className={`v2-dept-b${current ? " on" : ""}`} onClick={toggle} aria-haspopup="listbox" aria-expanded={open}
        style={{ "--dept": current?.color ?? "var(--nav-mut)" } as React.CSSProperties}>
        {current && <i />}<span>{current?.name ?? "Departments"}</span>
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="v2-dept-p">
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder={`Find a department (${depts.length})`} aria-label="Find a department" role="combobox" aria-expanded="true" aria-controls="v2-dept-list" />
          <ul id="v2-dept-list" role="listbox" aria-label="Departments">
            {shown.map((d) => {
              const i = pickable.indexOf(d);
              return d.source ? (
                <li key={d.id} role="option" aria-selected={d.id === current?.id}>
                  <Link href={hrefOf(d.id)} className={`v2-dept-o${i === at ? " at" : ""}`} onClick={() => setOpen(false)} onMouseEnter={() => setAt(i)}
                    style={{ "--dept": d.color } as React.CSSProperties}>
                    <i />{d.name}{d.id === current?.id && <b aria-hidden="true">✓</b>}
                  </Link>
                </li>
              ) : (
                <li key={d.id} role="option" aria-disabled="true" aria-selected={false}>
                  <span className="v2-dept-o soon" title="Coming next" style={{ "--dept": d.color } as React.CSSProperties}><i />{d.name}<em>soon</em></span>
                </li>
              );
            })}
            {!shown.length && <li className="v2-dept-none">No department matches “{q}”.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

// "3 to approve": always shown, quiet at none; the same rows as /approve, so the same as the floor's Plan to verify dots.
function ApproveCount({ on }: { on: boolean }) {
  const n = useApprovals()?.count ?? 0;
  return (
    <Link href="/approve" className={`v2-apv${n ? " has" : ""}${on ? " on" : ""}`} title={n ? `${n} waiting on your word: plans, north stars, roadmaps, must-asks and merges` : "Nothing waits on your approval"}>
      {n ? <b>{n}</b> : null}{n ? " to approve" : "Nothing to approve"}
    </Link>
  );
}

// The version this page's code was built as (empty under `next dev`).
const MINE = process.env.NEXT_PUBLIC_MC_RELEASE;

// "New version ready · Update": shown only when main is ahead of what's serving, or the server
// already moved on. Update builds beside the running version and swaps; once the new one serves,
// the page reloads once with its view handed over (view-keep.ts). A failed build says why and
// the page carries on as it was.
function UpdateChip() {
  const [s, setS] = useState<AppStatus | null>(null);
  const [asked, setAsked] = useState(0); // the update his press started, by its pid (-1: starting it; 0: he hasn't pressed)
  const [err, setErr] = useState("");
  useEffect(() => { restoreScroll(); }, []);
  useEffect(() => {
    let alive = true, timer = 0;
    const look = async () => {
      const r = await fetch("/api/app", { cache: "no-store" }).catch(() => null);
      const b = r?.ok ? ((await r.json().catch(() => null)) as AppStatus | null) : null;
      if (!alive) return;
      if (b) { setS(b); setPageStale(isStale(b, MINE)); }
      // His Update, answered (that update's own word, never an earlier one's): the new version
      // serves, so load it keeping the view; or it failed, and the page carries on.
      const u = b?.update;
      if (asked > 0 && u?.pid === asked) {
        if (u.state === "done" && b?.release && b.release !== MINE) return reloadKeepingView();
        if (u.state === "failed") { setAsked(0); setErr(u.why ?? "the update failed"); return; }
      }
      const busy = u?.state === "building" || u?.state === "swapping";
      timer = window.setTimeout(look, asked || busy ? 1500 : 30_000);
    };
    void look();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [asked]);
  const chip = chipOf(s, MINE);
  if (!chip.show && !asked) return null;
  const go = async () => {
    setErr("");
    if (chip.show && chip.state === "reload") return reloadKeepingView();
    setAsked(-1);
    const r = await fetch("/api/app", { method: "POST" }).catch(() => null);
    const pid = r?.ok ? ((await r.json().catch(() => null)) as { pid?: number } | null)?.pid : undefined;
    if (pid) setAsked(pid);
    else { setAsked(0); setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Mission Control didn't answer"); }
  };
  const updating = !!asked || (chip.show && chip.state === "updating");
  const why = err || (chip.show && chip.state === "failed" ? chip.why : "");
  const ahead = s?.ahead ?? 0;
  return (
    <div className={`v2-upd${updating ? " busy" : ""}${why ? " bad" : ""}`} role="status">
      {updating ? <span>Updating… <small>building beside this one</small></span>
        : <button type="button" onClick={() => void go()} title={why ? `Last try: ${why}` : ahead ? `${ahead} change${ahead === 1 ? "" : "s"} on main since this version. Builds beside it, then swaps; your view stays.` : "The server has a newer version: load it, keeping your view"}>
          <i aria-hidden="true" />{why ? "Update failed · Try again" : "New version ready"} <b>· Update</b>
        </button>}
    </div>
  );
}
