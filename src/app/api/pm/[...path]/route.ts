import { NextResponse } from "next/server";
import { Unauthorized } from "@/lib/pm/jira";
import { Refused, departmentsOnBoard, service, type Service } from "@/lib/pm/service";
import { isSourceId } from "@/lib/pm/sources";
import type { Speaker } from "@/lib/pm/types";
import { forViewer, markRead, readMarks } from "@/lib/pm/reads";
export const dynamic = "force-dynamic";

// The tracker's API, the same routes LITT serves under /pm/api (http.go @
// 19d4b1c), mounted here at /api/pm/{source} (legal, people-ops). Mission Control is local and single-user,
// so the caller is whoever owns the Jira token; there is no group check. JSON
// writes still require application/json, so another site can't post here.

type Ctx = { params: Promise<{ path: string[] }> };
const json = (status: number, v: unknown, headers?: Record<string, string>) => NextResponse.json(v, { status, headers });
const fail = (status: number, error: string) => json(status, { error });
const strip = (err: unknown, prefix: string) => (err as Error).message.replace(new RegExp(`^${prefix}: `), "");

let meCache: Promise<string> | null = null;
/** The token's Jira username, used as reporter and as "me" in the owner picker. */
function me(svc: Service): Promise<string> {
  meCache ??= svc.jira.myself().then((u) => u.name).catch((e) => { meCache = null; throw e; });
  return meCache;
}

async function body<T>(req: Request): Promise<T | Response> {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return fail(415, "send application/json");
  try { return (await req.json()) as T; } catch { return fail(400, "bad JSON"); }
}

function log(msg: string, f: Record<string, unknown>) { console.log(`[pm] ${msg}`, JSON.stringify(f)); }

async function route(req: Request, ctx: Ctx): Promise<Response> {
  const [source, ...parts] = (await ctx.params).path.map(decodeURIComponent);
  // GET /api/pm/departments: every department on the Feature Request board (listed, or found
  // by its title tag), for the heartbeat and `ops`, which read boards from here too.
  if (req.method === "GET" && source === "departments" && parts.length === 0) {
    return json(200, { departments: (await departmentsOnBoard()).map((d) => ({ id: d.id, name: d.name, color: d.color, project: d.project, known: d.known })) }, { "Cache-Control": "no-store" });
  }
  if (!isSourceId(source)) return fail(404, "not a tracker source");
  const svc = service(source);
  if (!svc) return fail(503, "Jira not configured: write your PAT to ~/.ops/jira.token");
  const BASE = `/api/pm/${source}`;
  const m = req.method;
  const [a, key, b, id] = parts;

  // GET /board
  if (m === "GET" && a === "board" && parts.length === 1) {
    try {
      // Unread counts are the viewer's own, filled on the way out; the cached board never carries them.
      const b = await svc.board();
      const who = await me(svc).catch(() => "");
      return json(200, forViewer(b, who ? readMarks(who) : {}), { "Cache-Control": "no-store" });
    } catch (e) {
      log("board load failed", { err: String(e) });
      return fail(502, e instanceof Unauthorized ? "Jira token rejected — it may have expired" : "Jira unreachable");
    }
  }
  if (m === "GET" && a === "me" && parts.length === 1) {
    try { return json(200, { email: await me(svc) }); } catch { return fail(502, "Jira didn't say who you are"); }
  }
  // GET /people/search?q=: anyone in Jira, for a speaker who isn't on the team list yet.
  if (m === "GET" && a === "people" && key === "search" && parts.length === 2) {
    try { return json(200, { people: await svc.findPeople(new URL(req.url).searchParams.get("q") ?? "") }); } catch { return fail(502, "Jira didn't return people"); }
  }
  if (m === "GET" && a === "people" && parts.length === 1) {
    try { return json(200, { people: await svc.people() }, { "Cache-Control": "private, max-age=300" }); } catch { return fail(502, "Jira didn't return the people list"); }
  }
  // POST /order { first, then }: "then" waits on "first" in its project (a Jira Blocks link).
  if (m === "POST" && a === "order" && parts.length === 1) {
    if (process.env.OPS_PREVIEW === "1") return fail(403, "Preview: actions are off");
    const r = await body<{ first?: string; then?: string }>(req);
    if (r instanceof Response) return r;
    const first = (r.first ?? "").trim().toUpperCase(), then = (r.then ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]+-\d+$/.test(first) || !/^[A-Z][A-Z0-9]+-\d+$/.test(then)) return fail(400, "first and then must be Jira keys");
    try {
      const res = await svc.order(first, then);
      log("ordered", { first, then, linked: res.linked });
      return json(200, { ok: true, linked: res.linked, first, then });
    } catch (e) {
      if (e instanceof Refused) return fail(400, strip(e, "update") || "can't order those two");
      log("order failed", { first, then, err: String(e) });
      return fail(502, "Jira didn't save the link");
    }
  }
  // POST /tasks
  if (m === "POST" && a === "tasks" && parts.length === 1) {
    const r = await body<Parameters<Service["create"]>[1]>(req);
    if (r instanceof Response) return r;
    try {
      const res = await svc.create(await me(svc).catch(() => ""), r);
      log("ticket created", { key: res.key, partial: res.partial });
      return json(201, res);
    } catch (e) {
      if (e instanceof Refused) return fail(400, e.message);
      log("create failed", { err: String(e) });
      return fail(502, "Jira didn't create the ticket");
    }
  }

  // POST /epics — a new project
  if (m === "POST" && a === "epics" && parts.length === 1) {
    const r = await body<Parameters<Service["createProject"]>[0]>(req);
    if (r instanceof Response) return r;
    try {
      const res = await svc.createProject(r);
      log("project created", { key: res.key, partial: res.partial });
      return json(201, res);
    } catch (e) {
      if (e instanceof Refused) return fail(400, e.message);
      log("project create failed", { err: String(e) });
      return fail(502, "Jira didn't create the project");
    }
  }

  if (a === "tasks" && key) {
    // PUT /tasks/{key}/plan
    if (m === "PUT" && b === "plan" && parts.length === 3) {
      const r = await body<{ start: string; end: string }>(req);
      if (r instanceof Response) return r;
      try {
        const res = await svc.setPlan(key, r);
        log("plan saved", { key, start: r.start, end: r.end, saved: res.saved });
        return json(200, res);
      } catch (e) {
        if (e instanceof Refused) return fail(400, "dates must be YYYY-MM-DD, end on or after start, on an open ticket in the tracker");
        log("plan save failed", { key, err: String(e) });
        return fail(502, "Jira didn't save the dates");
      }
    }
    // PUT /tasks/{key}/theme
    if (m === "PUT" && b === "theme" && parts.length === 3) {
      const r = await body<{ theme: string; before?: string; after?: string }>(req);
      if (r instanceof Response) return r;
      try {
        const task = await svc.setTheme(key, r);
        log("ticket moved", { key, ...r });
        return json(200, { task });
      } catch (e) {
        if (e instanceof Refused) return fail(400, "pick a roadmap theme for a ticket on the tracker");
        log("theme move failed", { key, err: String(e) });
        return fail(502, "Jira didn't save the move");
      }
    }
    // PUT /tasks/{key}/epic
    if (m === "PUT" && b === "epic" && parts.length === 3) {
      const r = await body<{ epic?: string; before?: string; after?: string }>(req);
      if (r instanceof Response) return r;
      try {
        const task = await svc.setEpic(key, r);
        log("ticket moved to project", { key, ...r });
        return json(200, { task });
      } catch (e) {
        if (e instanceof Refused) return fail(400, "pick a project on the tracker for a ticket that isn't one itself");
        log("project move failed", { key, err: String(e) });
        return fail(502, "Jira didn't save the move");
      }
    }
    // PATCH /tasks/{key}
    if (m === "PATCH" && parts.length === 2) {
      const r = await body<{ status?: string; owner?: string; start?: string; end?: string }>(req);
      if (r instanceof Response) return r;
      try {
        const res = await svc.update(key, r);
        log("ticket updated", { key, status: r.status, owner: r.owner, end: r.end });
        return json(200, res);
      } catch (e) {
        if (e instanceof Refused && e.kind === "transition") return fail(409, "Jira's workflow doesn't allow that status change from here");
        if (e instanceof Refused) return fail(400, strip(e, "dates") || "bad update");
        log("update failed", { key, err: String(e) });
        return fail(502, "Jira didn't save the change");
      }
    }
    // DELETE /tasks/{key}
    if (m === "DELETE" && parts.length === 2) {
      try {
        await svc.deleteTask(key);
        log("task deleted", { key });
        return json(200, { ok: true });
      } catch (e) {
        if (e instanceof Refused) return fail(404, "not a ticket on the tracker");
        log("task delete failed", { key, err: String(e) });
        return fail(502, "Jira didn't delete the ticket");
      }
    }
    // GET /tasks/{key}/detail
    if (m === "GET" && b === "detail" && parts.length === 3) {
      try {
        const d = await svc.detail(key);
        for (const f of d.files) f.download = `${BASE}/tasks/${encodeURIComponent(key)}/files/${f.id}`;
        return json(200, d, { "Cache-Control": "no-store" });
      } catch (e) {
        if (e instanceof Refused) return fail(404, "not a ticket on the tracker");
        log("detail load failed", { key, err: String(e) });
        return fail(502, "Jira didn't return the ticket's details");
      }
    }
    // POST /tasks/{key}/children
    if (m === "POST" && b === "children" && parts.length === 3) {
      const r = await body<{ title: string; requirement: boolean }>(req);
      if (r instanceof Response) return r;
      try {
        const child = await svc.addChild(key, r.title, !!r.requirement, await me(svc).catch(() => ""));
        log("child created", { parent: key, key: child.key, requirement: r.requirement });
        return json(201, child);
      } catch (e) {
        if (e instanceof Refused) return fail(400, e.message);
        log("child create failed", { parent: key, err: String(e) });
        return fail(502, "Jira didn't create the sub-task");
      }
    }
    // POST /tasks/{key}/files — the file is the raw body; its name rides in X-File-Name.
    if (m === "POST" && b === "files" && parts.length === 3) {
      let name = "";
      try { name = decodeURIComponent(req.headers.get("x-file-name") ?? ""); } catch { /* bad escape */ }
      if (!name) return fail(400, "send the file name in X-File-Name");
      try {
        const f = await svc.attachFile(key, name, await req.blob());
        f.download = `${BASE}/tasks/${encodeURIComponent(key)}/files/${f.id}`;
        log("file attached", { key, file: f.name, bytes: f.size });
        return json(201, f);
      } catch (e) {
        if (e instanceof Refused) return fail(400, e.message);
        log("upload failed", { key, err: String(e) });
        return fail(502, "Jira didn't take the file");
      }
    }
    // GET /tasks/{key}/files/{id}[?view=1]
    if (m === "GET" && b === "files" && id && parts.length === 4) {
      try {
        const { res, name } = await svc.openFile(key, id);
        // ?view=1 lets the panel render the file in place (PDF, images); the default stays a download.
        const disp = new URL(req.url).searchParams.get("view") === "1" ? "inline" : "attachment";
        return new Response(res.body, { status: 200, headers: {
          "Content-Type": res.headers.get("content-type") ?? "application/octet-stream",
          "Content-Disposition": `${disp}; filename="${name.replace(/"/g, "")}"`,
          "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
        } });
      } catch { return fail(404, "file not found"); }
    }
    // POST /tasks/{key}/read { through? }: this viewer has read the comments through the newest
    // one they saw (or now). The next board they load drops the bubble; nobody else's changes.
    if (m === "POST" && b === "read" && parts.length === 3) {
      // application/json like every other write, so another site can't post it; {} means "through now".
      if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return fail(415, "send application/json");
      let through = new Date().toISOString();
      const raw = await req.text();
      if (raw.trim()) {
        let r: { through?: string };
        try { r = JSON.parse(raw) as { through?: string }; } catch { return fail(400, "bad JSON"); }
        if (r.through) {
          if (Number.isNaN(Date.parse(r.through))) return fail(400, "through must be an RFC 3339 time");
          through = r.through;
        }
      }
      try {
        if (!(await svc.onBoard(key))) return fail(404, "not a ticket on the tracker");
        const who = await me(svc);
        markRead(who, key, through);
        return new NextResponse(null, { status: 204 });
      } catch (e) {
        log("mark read failed", { key, err: String(e) });
        return fail(502, "couldn't save the read mark");
      }
    }
    // PUT /tasks/{key}/comments/{id}/speaker { name, display }: who said it ("" clears it).
    if (m === "PUT" && b === "comments" && id && parts.length === 5 && parts[4] === "speaker") {
      const r = await body<Speaker>(req);
      if (r instanceof Response) return r;
      try {
        const c = await svc.setSpeaker(key, id, { ...r, setBy: await me(svc).catch(() => "") });
        log("comment speaker set", { key, id, speaker: r.name });
        return json(200, c);
      } catch (e) {
        if (e instanceof Refused) return e.message ? fail(400, e.message) : fail(404, "not a comment on a ticket on the tracker");
        log("comment speaker failed", { key, id, err: String(e) });
        return fail(502, "Jira didn't save who said it");
      }
    }
    // POST /tasks/{key}/comments/{id}/reactions { emoji }: toggles mine (the token's owner) on it.
    if (m === "POST" && b === "comments" && id && parts.length === 5 && parts[4] === "reactions") {
      const r = await body<{ emoji: string }>(req);
      if (r instanceof Response) return r;
      try {
        const who = await me(svc);
        const display = (await svc.people().catch(() => [])).find((p) => p.name === who)?.display ?? who;
        return json(200, await svc.react(key, id, r.emoji, { name: who, display }));
      } catch (e) {
        if (e instanceof Refused) return e.message ? fail(400, e.message) : fail(404, "not a comment on a ticket on the tracker");
        log("comment reaction failed", { key, id, err: String(e) });
        return fail(502, "Jira didn't save the reaction");
      }
    }
    // GET|POST /tasks/{key}/comments
    if (b === "comments" && parts.length === 3) {
      if (m === "GET") {
        try { return json(200, { comments: await svc.comments(key) }, { "Cache-Control": "no-store" }); } catch (e) {
          if (e instanceof Refused) return fail(404, "not a ticket on the tracker");
          log("comments load failed", { key, err: String(e) });
          return fail(502, "Jira didn't return the comments");
        }
      }
      if (m === "POST") {
        const r = await body<{ body: string; as?: Speaker }>(req);
        if (r instanceof Response) return r;
        try {
          const c = await svc.addComment(key, r.body, r.as, await me(svc).catch(() => ""));
          log("comment added", { key, id: c.id });
          return json(201, c);
        } catch (e) {
          if (e instanceof Refused) return fail(400, e.message);
          log("comment failed", { key, err: String(e) });
          return fail(502, "Jira didn't save the comment");
        }
      }
    }
  }

  if (a === "children" && key && parts.length === 2) {
    // PATCH /children/{key}
    if (m === "PATCH") {
      const r = await body<{ title?: string; requirement?: boolean; owner?: string; date?: string }>(req);
      if (r instanceof Response) return r;
      try {
        await svc.editChild(key, r);
        log("child edited", { key, requirement: r.requirement });
        return json(200, { ok: true });
      } catch (e) {
        if (e instanceof Refused) return fail(400, e.message);
        log("child edit failed", { key, err: String(e) });
        return fail(502, "Jira didn't save the change");
      }
    }
    // DELETE /children/{key}
    if (m === "DELETE") {
      try {
        await svc.deleteChild(key);
        log("child deleted", { key });
        return json(200, { ok: true });
      } catch (e) {
        if (e instanceof Refused) return fail(404, "not a sub-task on the tracker");
        log("child delete failed", { key, err: String(e) });
        return fail(502, "Jira didn't delete it");
      }
    }
  }
  return fail(404, "not found");
}

export const GET = route, POST = route, PUT = route, PATCH = route, DELETE = route;
