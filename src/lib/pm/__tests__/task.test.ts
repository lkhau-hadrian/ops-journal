// The issue → task mapping, ported case for case from LITT's
// pm/backend/tracker task_test.go and plan_test.go (Hadrian-MTV/litt @ 19d4b1c).
// These pin where a bar lands, so the copy draws exactly what LITT draws.
import assert from "node:assert/strict";
import test from "node:test";
import { normalize } from "../jira.ts";
import { DEFAULT_FIELD_IDS, DEFAULT_PROJECT_RULES, GENERAL_ID, SRC, THEMES, fromIssue, normalizePriority, planFromDescription, withPlanLine } from "../task.ts";

const today = Date.UTC(2026, 9, 12, 15);
const issue = (raw: string) => normalize(JSON.parse(raw));
const task = (raw: string) => fromIssue(issue(raw), "u", DEFAULT_FIELD_IDS, DEFAULT_PROJECT_RULES, today);

test("an unscheduled To Do lands today with a 7-day placeholder", () => {
  const t = task(`{"key":"ENTAPPS-72","fields":{"summary":"[Legal] Procurement check","status":{"name":"To Do","statusCategory":{"key":"new"}},
    "priority":{"name":"High"},"assignee":{"displayName":"Greg Harezlak"},"created":"2026-10-02T23:26:26.000+0000","updated":"2026-10-02T23:26:26.000+0000"}}`);
  assert.equal(t.start, "2026-10-12"); assert.equal(t.startSource, SRC.today);
  assert.equal(t.end, "2026-10-19"); assert.equal(t.endSource, SRC.placeholder); assert.equal(t.scheduled, false);
  assert.deepEqual([t.title, t.project, t.priority], ["Procurement check", "General", "P2"]);
  assert.deepEqual(t.missing, ["end date"]);
});

test("in progress starts when work started", () => {
  const t = task(`{"key":"ENTAPPS-82","fields":{"summary":"[LITT] NDA Portal: Coverage Check","status":{"name":"In Progress","statusCategory":{"key":"indeterminate"}},
    "priority":{"name":"Medium"},"created":"2026-10-07T18:13:07.000+0000","updated":"2026-10-08T16:09:46.000+0000","duedate":"2026-10-14"},
    "changelog":{"histories":[{"created":"2026-10-08T16:09:46.000+0000","items":[{"field":"status","fromString":"To Do","toString":"In Progress"}]}]}}`);
  assert.deepEqual([t.start, t.startSource], ["2026-10-08", SRC.started]);
  assert.deepEqual([t.end, t.endSource, t.scheduled], ["2026-10-14", SRC.due, true]);
  assert.equal(t.project, "NDA Portal"); // keyword beats [LITT]
  assert.deepEqual(t.missing, ["owner"]);
});

test("target fields and an explicit project win", () => {
  const t = task(`{"key":"ENTAPPS-15","fields":{"summary":"[TERMS] Harden seed script","status":{"name":"In Progress","statusCategory":{"key":"indeterminate"}},
    "priority":{"name":"P1"},"assignee":{"displayName":"Lannon Khau"},"labels":["pm:Terms-Publishing","pm-theme-4"],
    "created":"2026-09-01T17:39:12.000+0000","updated":"2026-10-01T05:03:54.000+0000",
    "duedate":"2026-10-30","customfield_10109":"2026-10-13","customfield_10110":"2026-10-24"}}`);
  assert.deepEqual([t.start, t.end, t.endSource], ["2026-10-13", "2026-10-24", SRC.targetEnd]);
  assert.deepEqual([t.project, t.projectSource, t.missing], ["Terms Publishing", "jira", null]);
});

test("an end before the start clamps the start", () => {
  const t = task(`{"key":"X-1","fields":{"summary":"late","status":{"name":"To Do","statusCategory":{"key":"new"}},
    "created":"2026-10-01T00:00:00.000+0000","updated":"2026-10-01T00:00:00.000+0000","duedate":"2026-10-05"}}`);
  assert.deepEqual([t.start, t.end], ["2026-10-05", "2026-10-05"]);
});

test("ENTAPPS's priorities fold onto P1–P4", () => {
  const cases: Record<string, string> = { Highest: "P1", P0: "P1", High: "P2", Medium: "P3", Low: "P4", P5: "P4", "No priority": "", "Improvement Idea": "" };
  for (const [k, v] of Object.entries(cases)) assert.equal(normalizePriority(k), v, k);
});

test("the tracker rule ignores NDA Tracker mentions", () => {
  assert.equal(task(`{"key":"ENTAPPS-66","fields":{"summary":"[LITT] View-only access to the Hadrian Legal - NDA Box folder for NDA Tracker users","status":{"statusCategory":{"key":"new"}},"created":"2026-10-02T00:00:00.000+0000","updated":"2026-10-02T00:00:00.000+0000"}}`).project, "LITT");
});

test("done without a resolution ends when moved to done", () => {
  const t = task(`{"key":"ENTAPPS-82","fields":{"summary":"[LITT] NDA Portal","status":{"name":"Done","statusCategory":{"key":"done"}},"resolutiondate":null,
    "created":"2026-10-07T18:13:07.000+0000","updated":"2026-10-13T00:00:00.000+0000"},
    "changelog":{"histories":[
      {"created":"2026-10-08T16:09:46.000+0000","items":[{"field":"status","toString":"In Progress"}]},
      {"created":"2026-10-12T22:37:00.000+0000","items":[{"field":"status","toString":"Done"}]}]}}`);
  assert.deepEqual([t.start, t.end, t.endSource, t.scheduled, t.missing], ["2026-10-08", "2026-10-12", SRC.finished, true, null]);
});

test("theme comes from the label; an unknown one is General", () => {
  assert.equal(task(`{"key":"ENTAPPS-80","fields":{"summary":"[Legal] - IronClad request form","status":{"statusCategory":{"key":"indeterminate"}},
    "labels":["feature-req-entapps","pm-theme-2"],"created":"2026-10-07T00:00:00.000+0000","updated":"2026-10-07T00:00:00.000+0000"}}`).theme, "pm-theme-2");
  assert.equal(task(`{"key":"X-2","fields":{"summary":"x","status":{"statusCategory":{"key":"new"}},"labels":["pm-theme-99"],
    "created":"2026-10-07T00:00:00.000+0000","updated":"2026-10-07T00:00:00.000+0000"}}`).theme, GENERAL_ID);
});

test("two theme labels are flagged", () => {
  const t = task(`{"key":"X-3","fields":{"summary":"x","status":{"statusCategory":{"key":"new"}},"labels":["pm-theme-1","pm-theme-2"],
    "created":"2026-10-07T00:00:00.000+0000","updated":"2026-10-07T00:00:00.000+0000","duedate":"2026-11-01"}}`);
  assert.equal(t.theme, "pm-theme-1");
  assert.deepEqual(t.missing, ["one theme only", "owner", "priority"]);
});

test("eight themes; General is the seventh, Future Projects the eighth", () => {
  assert.equal(THEMES.length, 8);
  assert.deepEqual([THEMES[6].id, THEMES[6].name], ["pm-theme-7", "General"]);
  assert.deepEqual([THEMES[7].id, THEMES[7].name], ["pm-theme-8", "Future Projects - Not in Process"]);
});

test("days are the Pacific calendar, not UTC", () => {
  // 00:22Z on the 14th is 5:22 PM Pacific on the 13th: the ticket was finished on the 13th.
  const t = task(`{"key":"ENTAPPS-82","fields":{"summary":"[LITT] NDA Portal","status":{"name":"Done","statusCategory":{"key":"done"}},"resolutiondate":null,
    "created":"2026-10-07T18:13:07.000+0000","updated":"2026-10-14T00:22:00.000+0000"},
    "changelog":{"histories":[
      {"created":"2026-10-08T16:09:46.000+0000","items":[{"field":"status","toString":"In Progress"}]},
      {"created":"2026-10-14T00:22:00.000+0000","items":[{"field":"status","toString":"Done"}]}]}}`);
  assert.deepEqual([t.actualEnd, t.end], ["2026-10-13", "2026-10-13"]);
});

test("actual and planned dates", () => {
  const done = task(`{"key":"ENTAPPS-66","fields":{"summary":"done","status":{"statusCategory":{"key":"done"}},
    "created":"2026-10-02T00:00:00.000+0000","updated":"2026-10-12T00:00:00.000+0000","duedate":"2026-10-10"},
    "changelog":{"histories":[
      {"created":"2026-10-02T18:00:00.000+0000","items":[{"field":"status","toString":"In Progress"}]},
      {"created":"2026-10-12T18:00:00.000+0000","items":[{"field":"status","toString":"Done"}]}]}}`);
  assert.deepEqual([done.actualStart, done.actualEnd, done.planStart, done.planEnd], ["2026-10-02", "2026-10-12", "", "2026-10-10"]);
  const todo = task(`{"key":"ENTAPPS-96","fields":{"summary":"todo","status":{"statusCategory":{"key":"new"}},
    "created":"2026-10-12T00:00:00.000+0000","updated":"2026-10-12T00:00:00.000+0000"}}`);
  assert.deepEqual([todo.actualStart, todo.actualEnd, todo.planStart, todo.planEnd], ["", "", "", ""]);
});

test("the Planned line reads back into the task, and junk lines don't parse", () => {
  const t = task(`{"key":"ENTAPPS-99","fields":{"summary":"[LITT] NDA Portal Part 2","status":{"name":"To Do","statusCategory":{"key":"new"}},
    "description":"Planned: 2026-10-20 -> 2026-10-31\\n\\nInclude Steps 11-19","duedate":"2026-10-31",
    "created":"2026-10-13T00:00:00.000+0000","updated":"2026-10-13T00:00:00.000+0000"}}`);
  assert.deepEqual([t.planStart, t.planEnd, t.start, t.scheduled], ["2026-10-20", "2026-10-31", "2026-10-20", true]);
  for (const d of ["", "no plan here", "Planned: soon → later", "Planned: 2026-13-01 → 2026-10-31"]) assert.deepEqual(planFromDescription(d), ["", ""], d);
  assert.equal(withPlanLine("Planned: 2026-01-01 → 2026-01-02\n\nbody", "", ""), "body");
});

test("the Planned line is added first, then rewritten in place", () => {
  const once = withPlanLine("Include Steps 11-19\n\nAttached is the doc.", "2026-10-14", "2026-10-30");
  assert.equal(once, "Planned: 2026-10-14 → 2026-10-30\n\nInclude Steps 11-19\n\nAttached is the doc.");
  const twice = withPlanLine(once, "2026-10-20", "2026-11-02");
  assert.equal(twice.split("Planned:").length - 1, 1);
  assert.ok(twice.startsWith("Planned: 2026-10-20 → 2026-11-02"));
});
