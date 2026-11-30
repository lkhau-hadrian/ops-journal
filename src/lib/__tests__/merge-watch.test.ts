// After any merge, the same checks, whoever merged (gh#416, FLOOR-13): a merge made on GitHub gets Build & Push,
// its pods' digest, a prepared Done (D3: only Lannon's click moves it), the PM's line and the Nexus line within
// the hour; a failed check is a flag, never a Done.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-merges-"));
const { answerMerge, beatMerges, digestIn, keysOf, mergeRows, readMerges, PODS_MS } = await import("../merge-watch.ts");
const { readDecisions } = await import("../decisions.ts");
type MergeIo = import("../merge-watch.ts").MergeIo;
type KubePod = import("../merge-watch.ts").KubePod;

const REPO = "Hadrian-MTV/litt";
const SHA = "851d218e415caedaf5c8057833199bf2ae6854ef";
const DIGEST = `sha256:${"a64c".repeat(16)}`, OLD = `sha256:${"0bad".repeat(16)}`, LATER = `sha256:${"9bcb".repeat(16)}`;
const MERGED = "2026-11-30T19:51:46.000Z";
const T = (m: number) => new Date(Date.parse(MERGED) + m * 60_000).toISOString();
const PR214 = { number: 214, title: "[ENTAPPS-1066] The live stream: GET /api/requests/events tells each signed-in page which requests it may see have changed", html_url: `https://github.com/${REPO}/pull/214`, merged_at: MERGED, merge_commit_sha: SHA, head: { ref: "agent/entapps-320-s3" } };

type Run = { id: number; name: string; status: string; conclusion: string | null; head_sha: string; head_branch: string; event: string; created_at: string; updated_at: string; html_url: string };
const run = (id: number, sha: string, status: string, conclusion: string | null, created = T(0), name = "Build & Push"): Run =>
  ({ id, name, status, conclusion, head_sha: sha, head_branch: "main", event: "push", created_at: created, updated_at: T(3), html_url: `https://github.com/${REPO}/actions/runs/${id}` });

/** GitHub, the clusters and Jira as the beat sees them; every write it makes is recorded. */
function world(o: { prs?: unknown[]; report?: boolean } = {}) {
  const w = {
    prs: o.prs ?? [PR214],
    build: run(1, SHA, "in_progress", null) as Run | null,
    later: [] as Run[],
    logs: { 1: `#12 pushing litt:851d218@${DIGEST}\n#13 litt:main@${DIGEST}` } as Record<number, string>,
    pods: { staging: DIGEST, prod: DIGEST } as Record<string, string>,
    podsErr: null as string | null,
    report: o.report ?? true,
    posts: [] as { seat: string; kind: string; key: string; text: string }[],
  };
  const pod = (env: string, digest: string, phase = "Running"): KubePod => ({ metadata: { name: `litt-${env}-${phase === "Running" ? "web" : "reconcile"}` }, status: { phase, startTime: T(3), containerStatuses: [{ imageID: `106006173564.dkr.ecr.us-gov-west-1.amazonaws.com/litt@${digest}` }] } });
  const io: MergeIo = {
    repos: () => [REPO],
    prefixes: () => ["ENTAPPS"],
    gh: async (route) => {
      if (route.startsWith(`repos/${REPO}/pulls?`)) return w.prs;
      if (route.includes("actions/runs?head_sha=")) return { total_count: 2, workflow_runs: [run(9, SHA, "completed", "success", T(0), "Backend"), ...(w.build ? [w.build] : [])] };
      if (route.includes("actions/runs?branch=main")) return { workflow_runs: w.later };
      const j = route.match(/actions\/runs\/(\d+)\/jobs$/);
      if (j) return { jobs: [{ id: Number(j[1]) * 10 }] };
      throw new Error(`unexpected GET ${route}`);
    },
    ghText: async (route) => w.logs[Number(route.match(/jobs\/(\d+)\/logs$/)![1]) / 10] ?? "",
    pods: async (t) => { if (w.podsErr) throw new Error(w.podsErr); return [pod(t.env, w.pods[t.env]), pod(t.env, OLD, "Succeeded")]; },
    issue: async (k) => ({ key: k, summary: "The live stream: GET /api/requests/events", status: "To Do", done: false, subtask: true, parent: "ENTAPPS-320" }),
    home: (k) => (k === "ENTAPPS-320" ? { epic: "ENTAPPS-292", dept: "legal" } : null),
    hasReport: () => w.report,
    post: (seat, m) => { w.posts.push({ seat, ...m }); return true; },
  };
  return { w, io };
}
const fresh = () => fs.rmSync(path.join(process.env.OPS_HOME!, "merges.json"), { force: true });
const rows = (report = true) => mergeRows(readMerges().merges, () => report);
function jira() {
  const calls: string[][] = [];
  return { calls, io: { isDone: async () => false, comment: async (k: string, b: string) => { calls.push(["comment", k, b]); }, done: async (...a: string[]) => { calls.push(["done", ...a]); }, hasReport: () => true } };
}

test("keysOf: every [KEY] in the title, else the branch's, of tracked projects only", () => {
  assert.deepEqual(keysOf("[ENTAPPS-742] [ENTAPPS-743] New Request Form", "agent/entapps-742-form", ["ENTAPPS"]), ["ENTAPPS-742", "ENTAPPS-743"]);
  assert.deepEqual(keysOf("fix(nexus): restore drafts", "agent/entapps-831-prod-cleanup", ["ENTAPPS"]), ["ENTAPPS-831"]);
  assert.deepEqual(keysOf("feat(kasm): manual sync (INFRA-2322)", "infra-2322-kasm", ["ENTAPPS"]), []);
  assert.deepEqual(keysOf("fix(nexus): always fit tables", "fix/present-mode", ["ENTAPPS"]), []);
});

test("digestIn: the digest pushed under the commit's tag, else main's", () => {
  assert.equal(digestIn(`litt:latest@${OLD}\nlitt:851d218@${DIGEST}`, "litt", SHA), DIGEST);
  assert.equal(digestIn(`litt:main@${LATER}`, "litt", SHA), LATER);
  assert.equal(digestIn("no digest here", "litt", SHA), null);
});

test("a merge made outside MC: Build & Push, both pods on its digest, a prepared Done, the PM's line and Nexus within the hour; nothing moves by itself", async () => {
  fresh();
  const { w, io } = world();
  // Unmerged, unkeyed and older-than-the-first-look PRs are left alone.
  w.prs = [PR214, { ...PR214, number: 213, merged_at: null }, { ...PR214, number: 1394, title: "fix(nexus): always fit tables", head: { ref: "fix/tables" } }, { ...PR214, number: 200, merged_at: T(-120) }];
  const one = await beatMerges(io, T(1));
  assert.deepEqual(readMerges().merges.map((m) => [m.id, m.state, m.keys]), [[`${REPO}#214`, "build", ["ENTAPPS-1066"]]], one.join("\n"));
  assert.equal(rows().length, 0, "nothing to click while it builds");
  assert.equal(w.posts.length, 0);

  w.build = run(1, SHA, "completed", "success");
  await beatMerges(io, T(6));
  const m = readMerges().merges[0];
  assert.equal(m.state, "ready");
  assert.equal(m.build?.digest, DIGEST);
  assert.deepEqual(m.pods?.map((p) => [p.env, p.ok]), [["staging", true], ["prod", true]], "the finished reconcile job isn't counted");
  assert.ok(Date.parse(T(6)) - Date.parse(MERGED) < 60 * 60_000, "within the hour");

  const [row] = rows();
  assert.equal(row.kind, "merged");
  assert.equal(row.subtask, "ENTAPPS-1066");
  assert.equal(row.key, "ENTAPPS-320");
  assert.match(row.title, /move The live stream.*\(ENTAPPS-1066\) to Done\?/);
  assert.match(row.detail, /staging litt-staging-web on it since 11:54 AM PT; prod litt-prod-web on it since 11:54 AM PT\./);
  assert.deepEqual(row.buttons.map((b) => b.label), ["Move to Done", "Not yet"]);

  assert.equal(w.posts.length, 1);
  const [line] = w.posts;
  assert.equal(line.seat, "pm.ENTAPPS-292");
  assert.match(line.text, /Hadrian-MTV\/litt#214 merged on Nov 30, 11:51 AM PT/);
  assert.match(line.text, /ENTAPPS-1066 \(To Do\): its Done is prepared on Needs you for Lannon's click/);
  assert.match(line.text, /Nexus DEL-2024, prepared for you to post .*"Merged ENTAPPS-1066 \(https:\/\/github.com\/Hadrian-MTV\/litt\/pull\/214\)/);
  assert.match(line.text, /ops report pm ENTAPPS-292/);

  await beatMerges(io, T(16));
  assert.equal(w.posts.length, 1, "the PM is told once");

  // Lannon's click: a comment with the PR and the pod check, then the status, nothing else.
  const j = jira();
  const r = await answerMerge(`${REPO}#214`, "done", "ENTAPPS-1066", j.io, T(20));
  assert.deepEqual(r, { ok: true, note: "ENTAPPS-1066 moved to Done, with the PR link and the pod check" });
  assert.equal(j.calls[0][0], "comment");
  assert.match(j.calls[0][2], /merged in https:\/\/github.com\/Hadrian-MTV\/litt\/pull\/214 \(commit 851d218/);
  assert.match(j.calls[0][2], /prod litt-prod-web on it since/);
  assert.deepEqual(j.calls[1], ["done", "ENTAPPS-1066"]);
  assert.equal(rows().length, 0, "the row clears");
  const d = readDecisions("ENTAPPS-320").at(-1)!;
  assert.equal(d.subtask, "ENTAPPS-1066"); assert.equal(d.answer, "Move to Done"); assert.equal(d.by, "Lannon");
  const again = await answerMerge(`${REPO}#214`, "done", "ENTAPPS-1066", j.io, T(21));
  assert.equal(again.ok, false);
  assert.equal(j.calls.length, 2, "never twice");
  await beatMerges(io, T(26));
  assert.equal(readMerges().merges[0].subs?.[0].settled?.answer, "done", "a later beat keeps his click");
});

test("no Done row until the completion report is filed; the PM is told to file it", async () => {
  fresh();
  const { w, io } = world({ report: false });
  w.build = run(1, SHA, "completed", "success");
  await beatMerges(io, T(5));
  assert.equal(rows(false).length, 0);
  assert.match(w.posts[0].text, /ENTAPPS-1066 \(To Do\): file its completion report first/);
  const r = await answerMerge(`${REPO}#214`, "done", "ENTAPPS-1066", { ...jira().io, hasReport: () => false }, T(6));
  assert.deepEqual(r, { ok: false, status: 409, error: "ENTAPPS-1066 has no completion report saying it's done" });
  assert.equal(rows(true).length, 1, "the row appears once the report is there");
});

test("a failing pod check is a flag, never a Done; Check again runs it again", async () => {
  fresh();
  const { w, io } = world();
  w.build = run(1, SHA, "completed", "success");
  w.pods.prod = OLD;
  await beatMerges(io, T(6));
  assert.equal(readMerges().merges[0].state, "pods", "pods get time to roll");
  assert.equal(rows().length, 0);
  await beatMerges(io, T(PODS_MS / 60_000 + 1));
  const m = readMerges().merges[0];
  assert.equal(m.state, "flag");
  assert.match(m.flag!, /prod litt-prod-web runs sha256:0bad0bad, not Build & Push's sha256:a64ca64c 51 minutes after the merge/);
  const [row, ...more] = rows();
  assert.equal(more.length, 0, "no Done row beside the flag");
  assert.equal(row.kind, "flag");
  assert.deepEqual(row.buttons.map((b) => b.label), ["Check again", "Dismiss"]);
  assert.equal(w.posts.at(-1)!.kind, "merge-flag");
  assert.match(w.posts.at(-1)!.text, /A post-merge check failed: prod litt-prod-web runs/);

  const j = jira();
  const no = await answerMerge(`${REPO}#214`, "done", "ENTAPPS-1066", j.io, T(52));
  assert.deepEqual(no, { ok: false, status: 409, error: "its post-merge checks haven't passed: no Done" });
  assert.equal(j.calls.length, 0);

  assert.equal((await answerMerge(`${REPO}#214`, "recheck", undefined, j.io, T(55))).ok, true);
  w.pods.prod = DIGEST;
  await beatMerges(io, T(60));
  assert.equal(readMerges().merges[0].state, "ready");
  assert.equal(rows()[0].kind, "merged");
  assert.equal(w.posts.length, 2, "the PM hears the pass after the flag");
});

test("a failed Build & Push is a flag at once; pods that can't be read are a flag past the deadline", async () => {
  fresh();
  const a = world();
  a.w.build = run(1, SHA, "completed", "failure");
  await beatMerges(a.io, T(4));
  assert.match(readMerges().merges[0].flag!, /Build & Push ended failure on 851d218/);

  fresh();
  const b = world();
  b.w.build = run(1, SHA, "completed", "success");
  b.w.podsErr = "Unable to connect to the server";
  await beatMerges(b.io, T(5));
  assert.equal(readMerges().merges[0].state, "pods");
  await beatMerges(b.io, T(PODS_MS / 60_000 + 2));
  assert.match(readMerges().merges[0].flag!, /couldn't read the staging pods \(Unable to connect.*; couldn't read the prod pods/);

  fresh();
  const c = world();
  c.w.build = null;
  await beatMerges(c.io, T(20));
  assert.match(readMerges().merges[0].flag!, /no Build & Push run on 851d218 20 minutes after the merge/);
});

test("pods already on a later main build carry this merge too", async () => {
  fresh();
  const { w, io } = world();
  w.build = run(1, SHA, "completed", "success");
  w.pods = { staging: LATER, prod: LATER };
  w.later = [run(2, "9bcbe72aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "completed", "success", T(30)), run(1, SHA, "completed", "success")];
  w.logs[2] = `litt:9bcbe72@${LATER}`;
  await beatMerges(io, T(40));
  assert.equal(readMerges().merges[0].state, "ready");
  assert.match(rows()[0].detail, /staging litt-staging-web on a later build of main, sha256:9bcb9bcb/, "never says the pods run this build when they run a later one");
});

test("a sub-task already Done, or a ticket that isn't a sub-task, gets no Done row", async () => {
  fresh();
  const { w, io } = world();
  w.build = run(1, SHA, "completed", "success");
  w.prs = [{ ...PR214, title: "[ENTAPPS-1066] [ENTAPPS-742] Both" }];
  io.issue = async (k) => (k === "ENTAPPS-742"
    ? { key: k, summary: "New Request Form", status: "In Progress", done: false, subtask: false, parent: null }
    : { key: k, summary: "The live stream", status: "Done", done: true, subtask: true, parent: "ENTAPPS-320" });
  await beatMerges(io, T(5));
  assert.equal(rows().length, 0);
  assert.match(w.posts[0].text, /ENTAPPS-1066 is already Done\./);
  assert.match(w.posts[0].text, /ENTAPPS-742 is a ticket, not a sub-task: its status stays your call\./);
});
