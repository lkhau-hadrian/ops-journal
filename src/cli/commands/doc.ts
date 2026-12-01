// ops doc|writeup|score: the department docs.
import fs from "node:fs";
import { execFile } from "node:child_process";
import { readReport } from "../../lib/chain.ts";
import { readCrew } from "../../lib/crew.ts";
import { loopOf } from "../../lib/build-loop.ts";
import { historyNow } from "../../lib/prs.ts";
import { FLAG_LABEL, hrs, line as scoreLine, n as num, scoreOf, sectionHtml } from "../../lib/scoreboard.ts";
import { PARTS, isPart, partsOf, type PartData, type PartId } from "../../lib/framework.ts";
import { appendSection, deleteSection, editPart, editSection, partText, sectionHtml as docSectionHtml, upsertWriteup, writeupPreview, deptIdFor, filePending, listDocs, newDoc, readDoc, readLog, readSuggestions, refreshBoards, runningDoc, setStand, slugOf, snapshotDocs, standFromReport, standings, startDocs, suggestDoc, waitingAll } from "../../lib/docs.ts";
import { CHAPTER_BLOCK, esc, isChapter, kitHelp, kitPage, outline } from "../../lib/doc-kit.ts";
import { CHAPTERS, OUTLOOKS, type Outlook } from "../../lib/docs-types.ts";
import { type Args, arr, str, out, die, JIRA_KEY, DEPT_NAMES, MC_SCOPE, leadTitle, BOARD_URL, DOCS_URL, boardRows, boardUp } from "../shared.ts";

/** ops doc append's page into a department's running doc (ops floor append too): checked as append checks it. */
export function appendFrom(a: Args, dept: string, by: string) {
  const five = CHAPTERS.map((c) => `${c.id} (${c.title})`).join(", ");
  const chapter = isChapter(a.chapter) ? a.chapter : die(`${a.chapter === undefined ? "which chapter?" : `no chapter "${String(a.chapter)}".`} Every section goes in one of the five: --chapter ${five}. Nothing was added.`);
  const file = str(a.html) ?? str(a.body) ?? die('usage: ops doc append <dept> --chapter <chapter> [--doc <name>] --title "…" --html <file> | --body <file> [--living]');
  const raw = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`);
  const needs = str(a.body) ? CHAPTER_BLOCK[chapter].needs : null;
  if (needs && !raw.includes(needs)) die(`a ${chapter} page is ${CHAPTER_BLOCK[chapter].block.split("\n")[0]} It needs ${needs}; see ops doc kit ${chapter}. Nothing was added.`);
  const title = str(a.title) ?? (/<title>([^<]*)<\/title>/i.exec(raw)?.[1].trim() || die("pass --title"));
  const facts = arr(a.fact).map((f) => [f.slice(0, f.indexOf("=")), f.slice(f.indexOf("=") + 1)] as [string, string]);
  const html = str(a.body) ? kitPage({ title, eyebrow: str(a.eyebrow), lede: str(a.lede), facts, foot: arr(a.foot), body: raw }) : raw;
  const r = appendSection(dept, { title, html, chapter, project: str(a.project), doc: str(a.doc), living: a.living === true, key: str(a.key), line: str(a.line) ?? str(a.lede), by });
  const live = r.doc.sections.filter((s) => !s.deleted).length;
  return { ok: true, doc: `${r.doc.dept}/${r.doc.id}`, chapter, section: r.section.id, title: r.section.title, updated: r.updated, version: r.section.versions.at(-1)!.n, sections: live, open: `${DOCS_URL}/docs/${r.doc.dept}/${r.doc.id}#s=${r.section.id}` };
}

export const cmds = {
  // ops writeup <KEY|EPIC|gh#N|dept> [--part stands|risks --html <file>]… [--outlook <word>] [--line "…"] [--ticket|--project] [--dry]
  // (gh#227): the subject's one living write-up in chapter stand, its facts read fresh, the seat's
  // words for stands and risks. The same section every time; a part Lannon wrote keeps his words.
  writeup(a) {
    const word = a._[0] ?? die("usage: ops writeup <KEY|EPIC|gh#N|dept> [--part stands|risks --html <file>]… [--outlook on track|at risk|blocked|done] [--line \"…\"] [--dry]");
    const ids = arr(a.part), files = arr(a.html), words: Record<string, { status?: string; line?: string; html?: string }> = {};
    if (ids.length !== files.length) die("each --part needs its --html <file>, in pairs");
    return import("../../lib/framework-facts.ts").then(async (ff) => {
      ids.forEach((id, i) => { if (!ff.WORD_PARTS.includes(id as never)) die(`--part ${id}: only ${ff.WORD_PARTS.join(" and ")} are words. The others are read from git, gh, Jira and the plan; change one on Lannon's word in the doc.`); words[id] = { html: fs.existsSync(files[i]) ? fs.readFileSync(files[i], "utf8") : die(`no file ${files[i]}`) }; });
      if (str(a.outlook) || str(a.line)) words.stands = { ...words.stands, ...(str(a.outlook) ? { status: str(a.outlook) } : {}), ...(str(a.line) ? { line: str(a.line) } : {}) };
      const gh = (n: number) => new Promise<string | null>((ok) => execFile("gh", ["issue", "view", String(n), "--json", "title", "-q", ".title"], { timeout: 20_000 }, (e, o) => ok(e ? null : o.trim() || null)));
      const w = await ff.writeupOf(word, await ff.liveFactReaders(), { by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you", words, kind: a.ticket === true ? "ticket" : a.project === true ? "project" : undefined, issueTitle: gh });
      for (const m of w.missing) console.error(`left out ${m.part}: ${m.why}`);
      // --dry: the page the section would become (writeupPreview: the write the real one makes, his parts kept), nothing written (gh#232).
      if (a.dry === true) { const { partsOf } = await import("../../lib/framework.ts"); const pv = writeupPreview(w.dept, w); return out({ ok: true, dry: true, subject: w.subject, dept: w.dept, doc: pv.doc, section: pv.section, title: w.title, parts: Object.keys(partsOf(pv.html)), kept: pv.kept, suggested: pv.suggested, changed: pv.changed, html: pv.html }); }
      const r = upsertWriteup(w.dept, w);
      if (r.warning) console.error(r.warning);
      out({ ok: true, subject: w.subject, doc: `${r.doc.dept}/${r.doc.id}`, section: r.section.id, made: r.made, wrote: r.wrote, version: r.section.versions.at(-1)!.n, kept: r.kept, open: `${DOCS_URL}/docs/${r.doc.dept}/${r.doc.id}#s=${r.section.id}` });
    }).catch((e) => die((e as Error).message));
  },
  // ops score <JIRA-KEY> [--html] — the ticket's retro scoreboard (lib/scoreboard.ts): every
  // item's review rounds, CI cycles, lines against budget and hours, from the loop and gh.
  // --html prints the Scoreboard section for the completion report, ready to paste.
  score(a) {
    const key = (a._[0] ?? die("usage: ops score <JIRA-KEY> [--html]")).toUpperCase();
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    const c = readCrew(key);
    const s = scoreOf(key, loopOf(c), c.log, historyNow);
    if (!s.rows.length) die(`${key} has no items through the build loop yet`);
    if (a.html === true) return console.log(sectionHtml(s));
    console.log(`${key} · ${scoreLine(s)}`);
    for (const r of s.rows) console.log(`  ${r.key}${r.pr ? ` #${r.pr.number}` : ""} · ${r.state} · rounds ${r.sentBack}/${num(r.yours)} · CI ${num(r.ci)} · ${r.size ? `+${r.size.add} −${r.size.del}` : "lines –"} · ready ${hrs(r.hours.ready)} · merge ${hrs(r.hours.merge)}${r.flags.length ? ` · ${r.flags.map((f) => FLAG_LABEL[f]).join(", ")}` : ""}`);
  },
  // ops doc — running docs (#108): one living HTML doc per department that agents add to.
  //   ops doc append <dept> --chapter stand|decisions|changes|notes|open [--doc <name>] --title "…" --html <file> [--living] [--key <JIRA>] [--project "…"] [--line "…"]
  //   ops doc append <dept> --chapter … --body <file> [--eyebrow "…"] [--lede "…"] [--fact "When=18 Nov"…] [--foot "…"…]   the chapter's own blocks, put in the running-doc look
  //   ops doc stand <dept> [--doc <name>] --text "…" | --html <file> [--outlook "on track"|"at risk"|blocked [--why "…"]]
  //                                                                      where things stand, on the doc's summary: its owner's words, and how it's going
  //   ops doc log [<dept>] [--limit 50]                                  who started, archived, renamed or added to which doc, newest first
  //   ops doc snapshot [--keep 14]                                       a dated copy of the whole docs folder in ~/.ops/backups/docs (the heartbeat takes one a day)
  //   ops doc waiting [<dept>]                                           everything waiting across the running docs: on Lannon first, then blocked on someone else
  //   ops doc standing [<dept>] [--fill [--dry]]                         which docs' standing is not written or has fallen behind its entries;
  //                                                                      --fill writes each from its director's or project manager's latest report
  //   ops doc pdf <dept> <doc> [--section <id>…]                         Save as PDF, ink drawn in, into ~/Documents/remarkable
  //   ops doc kit [<chapter>]                                            each chapter's block, for a --body page
  //   Every doc has the same five chapters, and every section goes in one: append refuses without --chapter.
  //   ops doc start-all [--dry] [--word "…"]                             a doc for every department (its director's) and every project on the board (its PM's) that has none; the Start cards' notes go in
  //   ops doc board [<dept>]                                             read Jira's board again into each running doc's "Where things stand"
  //   ops doc list [<dept>]
  //   ops doc new <dept> [--doc <name>] [--title "…"] [--project "…"]   Lannon only: archives the running one
  //   ops doc suggest <dept> --title "…" --why "…" [--project "…"]       an agent's ask; Lannon answers in the app
  doc(a) {
    const sub = a._.shift();
    const dept = () => deptIdFor(a._[0] ?? die("which department? e.g. legal"));
    const agent = () => !!(process.env.OPS_ROLE || process.env.OPS_SEAT || process.env.OPS_WORKER);
    if (sub === "append") return out(appendFrom(a, deptIdFor(a._[0] ?? die("which department? e.g. legal")), process.env.OPS_SEAT || process.env.OPS_ROLE || "you"));
    if (sub === "list" || sub === undefined) {
      const d = a._[0] ? dept() : undefined;
      return out(listDocs(d).map((r) => ({ doc: `${r.dept}/${r.id}`, title: r.title, status: r.status, sections: r.count, updated: r.updated, ...(r.project ? { project: r.project } : {}) })));
    }
    if (sub === "new") {
      if (agent()) die("only Lannon starts a new doc: suggest one instead with ops doc suggest <dept> --title \"…\" --why \"…\"");
      const r = newDoc(dept(), { name: str(a.doc), title: str(a.title), project: str(a.project), by: "lannon" });
      return out({ ok: true, doc: `${r.doc.dept}/${r.doc.id}`, archived: r.archived ? `${r.archived.dept}/${r.archived.id}` : null, chapters: outline(r.doc).map((c) => `${c.n}. ${c.title}`) });
    }
    if (sub === "suggest") {
      const s = suggestDoc({ dept: dept(), title: str(a.title) ?? die('pass --title "…"'), why: str(a.why) ?? die('pass --why "…"'), project: str(a.project), by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you" });
      return out({ ok: true, suggestion: s, note: "Lannon sees a Start / No card in the Docs tab; keep appending to the running doc until he starts it" });
    }
    if (sub === "suggestions") return out(readSuggestions());
    if (sub === "pdf") {
      const d = dept(), name = a._[1] ?? die("usage: ops doc pdf <dept> <doc> [--section <id>…] [--no-ink]");
      return import("../../lib/doc-pdf.ts").then(({ docPdf }) => docPdf(d, slugOf(name), { sections: arr(a.section), ink: a["no-ink"] !== true }))
        .then((r) => out({ ok: true, ...r })).catch((e) => die((e as Error).message));
    }
    // What the board says about each department and its projects, into their running docs. Facts only; a doc whose facts didn't change isn't written.
    const readBoards = (depts: string[]) => depts.flatMap((d) => refreshBoards(d, boardRows(d)));
    if (sub === "board") {
      if (!boardUp()) die(`can't reach the board at ${BOARD_URL}: nothing changed`);
      return out({ ok: true, changed: readBoards(a._[0] ? [dept()] : Object.keys(DEPT_NAMES)) });
    }
    if (sub === "start-all") {
      const dry = a.dry === true;
      if (!dry && agent() && !str(a.word)) die('starting docs is Lannon\'s to ask for: pass --word "<where he said it>", or --dry to see what it would start');
      if (!boardUp()) die(`can't reach the board at ${BOARD_URL}: nothing started`);
      const scopes = [...new Set([...Object.keys(DEPT_NAMES), MC_SCOPE])].map((d) => ({ dept: d, name: DEPT_NAMES[d]?.name, epics: boardRows(d).filter((r) => r.isEpic && r.statusCategory !== "done").map((r) => ({ key: r.key, title: r.title })) }));
      const started = startDocs(scopes, dry);
      const notes = filePending(dry, dry ? started : []);
      const read = dry ? [] : readBoards(Object.keys(DEPT_NAMES));
      return out({ ok: true, dry, ...(str(a.word) ? { word: str(a.word) } : {}), started, notes, boardRead: read.length, running: listDocs().filter((r) => r.status === "running").length + (dry ? started.length : 0) });
    }
    if (sub === "kit") return console.log(kitHelp(a._[0] === undefined ? undefined : isChapter(a._[0]) ? a._[0] : die(`no chapter "${a._[0]}": ${CHAPTERS.map((c) => c.id).join(" | ")}`)));
    if (sub === "stand") {
      const file = str(a.html), text = str(a.text) ?? (file ? "" : die('usage: ops doc stand <dept> [--doc <name>] --text "…" | --html <file>'));
      const html = file ? (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`)) : text.split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join("");
      const look = str(a.outlook)?.toLowerCase().replace(/[-_]/g, " ");
      if (look && !(OUTLOOKS as readonly string[]).includes(look)) die(`--outlook is one of: ${OUTLOOKS.map((o) => `"${o}"`).join(", ")}`);
      try {
        const m = setStand(dept(), { html, doc: str(a.doc), outlook: look as Outlook | undefined, why: str(a.why), by: process.env.OPS_SEAT || process.env.OPS_ROLE || "you" });
        return out({ ok: true, doc: `${m.dept}/${m.id}`, standing: m.standing, version: m.summary?.versions.at(-1)?.n, open: `${DOCS_URL}/docs/${m.dept}/${m.id}` });
      } catch (e) { die((e as Error).message); }
    }
    if (sub === "log") return out(readLog(a._[0] ? dept() : undefined, Number(str(a.limit)) || 50));
    if (sub === "snapshot") { try { return out({ ok: true, ...snapshotDocs(Number(str(a.keep)) || 14) }); } catch (e) { die((e as Error).message); } }
    if (sub === "waiting") {
      const rows = waitingAll(a._[0] ? dept() : undefined);
      const line = (r: (typeof rows)[number]) => ({ what: r.what, ...(r.lannon ? {} : { on: r.on }), doc: `${r.dept}/${r.doc}`, by: r.by, at: r.at, open: `${DOCS_URL}/docs/${r.dept}/${r.doc}#open` });
      return out({ onLannon: rows.filter((r) => r.lannon).map(line), blockedOnOthers: rows.filter((r) => !r.lannon).map(line), notSaid: standings(a._[0] ? dept() : undefined).filter((x) => x.state !== "current").map((x) => `${x.doc} (${x.state})`) });
    }
    if (sub === "standing") {
      // --fill: a doc whose owner has already reported gets that report as its standing. Their words, nothing written by this command.
      if (a.fill === true) {
        const only = a._[0] ? dept() : undefined, filled: { doc: string; from: string; outlook?: string }[] = [], skipped: { doc: string; why: string }[] = [];
        for (const d of standings(only)) {
          const m = readDoc(d.doc.split("/")[0], d.doc.split("/")[1])!;
          const r = m.project ? readReport("pm", m.project.toUpperCase()) : readReport("director", m.dept);
          const why = !r ? `no ${d.owner}'s report yet` : r.by !== "agent" ? `only the heartbeat's roll-up, not the ${d.owner}'s own report` : m.standing && m.standing.at >= r.at ? "its standing is newer than the report" : "";
          if (why) { skipped.push({ doc: d.doc, why }); continue; }
          const who = leadTitle(m.project ? "pm" : "director", m.project ? m.project.toUpperCase() : m.dept);
          const done = a.dry === true ? m : standFromReport(r!, who);
          if (done) filled.push({ doc: d.doc, from: `${who}, ${r!.at.slice(0, 16)}Z`, outlook: r!.health });
        }
        return out({ ok: true, dry: a.dry === true, filled, skipped });
      }
      const all = standings(a._[0] ? dept() : undefined), owe = all.filter((x) => x.state !== "current");
      return out({ running: all.length, current: all.length - owe.length, notWritten: owe.filter((x) => x.state === "not written").length, behind: owe.filter((x) => x.state === "behind").length, docs: all });
    }
    // ops doc show <dept> <doc> <section> [--part <id>] (gh#230): one section, or one part of a write-up, as it reads now.
    if (sub === "show" && a._[2]) {
      const d = dept(), doc = slugOf(a._[1]), sid = a._[2], m = readDoc(d, doc) ?? die(`no doc ${d}/${doc}`);
      const s = m.sections.find((x) => x.id === sid) ?? die(`no section ${sid} in ${d}/${doc}: ops doc show ${d} ${doc} lists them`);
      const html = docSectionHtml(d, doc, sid) ?? die(`${sid} has no text`), last = s.versions.at(-1)!, parts = partsOf(html);
      const one = (id: PartId) => ({ part: id, owner: last.parts?.[id]?.by ?? null, ...parts[id], text: partText(parts[id]) });
      if (str(a.part)) { const id = isPart(a.part) ? a.part : die(`no part "${String(a.part)}": ${PARTS.map((p) => p.id).join(", ")}`); return out(id in parts ? { ok: true, section: sid, version: last.n, ...one(id) } : { ok: true, section: sid, version: last.n, part: id, absent: true }); }
      return out({ ok: true, section: sid, title: s.title, version: last.n, ...(s.subject ? { subject: s.subject, parts: PARTS.filter((p) => p.id in parts).map((p) => one(p.id)) } : { html }) });
    }
    // ops doc edit <dept> <doc> <section> --part <id> (--html <file> | --line "…" | --outlook <word> | --remove) --because "<his words>" (gh#230):
    // one part of a write-up, as Lannon asked. From a seat it needs his words; the part is his from then on.
    if (sub === "edit") {
      const usage = 'usage: ops doc edit <dept> <doc> <section> [--part <id>] (--html <file> | --line "…" | --outlook <word> | --remove) --because "<his words>"';
      const d = dept(), doc = slugOf(a._[1] ?? die(usage)), sid = a._[2] ?? die(usage);
      // A whole section, no --part (1 Dec, ENTAPPS-320's "road to done"): --html is its next version (every earlier one stays), --remove hides it.
      if (a.part === undefined && (str(a.html) || a.remove === true)) {
        const seat = process.env.OPS_SEAT || process.env.OPS_ROLE || process.env.OPS_WORKER, because = str(a.because)?.trim();
        if (seat && !because) die(`on Lannon's word only: pass --because "<his words>", quoting what he asked. Nothing was changed.`);
        const by = seat ? `${seat} on Lannon's word` : "lannon";
        try {
          if (a.remove === true) { const s = deleteSection(d, doc, sid); return out({ ok: true, doc: `${d}/${doc}`, section: sid, removed: true, title: s.title, by, ...(because ? { because } : {}), note: "hidden from the doc; its versions stay, and it can be brought back" }); }
          const file = str(a.html)!, html = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`);
          const s = editSection(d, doc, sid, html, by, because);
          return out({ ok: true, doc: `${d}/${doc}`, section: sid, version: s.versions.at(-1)!.n, by, ...(because ? { because } : {}), open: `${DOCS_URL}/docs/${d}/${doc}#s=${sid}` });
        } catch (e) { die(`${(e as Error).message}. Nothing was changed.`); }
      }
      const id = isPart(a.part) ? a.part : die(a.part === undefined ? `which part? --part ${PARTS.map((p) => p.id).join("|")}` : `no part "${String(a.part)}": ${PARTS.map((p) => p.id).join(", ")}`);
      const seat = process.env.OPS_SEAT || process.env.OPS_ROLE || process.env.OPS_WORKER, because = str(a.because)?.trim();
      if (seat && !because) die(`on Lannon's word only: pass --because "<his words>", quoting what he asked. Nothing was changed.`);
      const file = str(a.html), given: PartData = { ...(file ? { html: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : die(`no file ${file}`) } : {}), ...(str(a.line) ? { line: str(a.line) } : {}), ...(str(a.outlook) ? { status: str(a.outlook) } : {}) };
      if (a.remove !== true && !Object.keys(given).length) die(`what's the new text? --html <file>, --line "…", --outlook <word>, or --remove. ${usage}`);
      const by = seat ? `${seat} on Lannon's word` : "lannon";
      try {
        const r = editPart(d, doc, sid, id, a.remove === true ? null : given, by, because);
        return out({ ok: true, doc: `${d}/${doc}`, section: sid, part: id, wrote: r.wrote, version: r.section.versions.at(-1)!.n, by, ...(because ? { because } : {}), open: `${DOCS_URL}/docs/${d}/${doc}#s=${sid}` });
      } catch (e) { die(`${(e as Error).message}. Nothing was changed.`); }
    }
    if (sub === "show") {
      const d = dept(), m = a._[1] ? readDoc(d, slugOf(a._[1])) : runningDoc(d, slugOf(str(a.doc) ?? d));
      // The doc as it reads: its five chapters, each with its entries.
      return m ? out({ ...m, summary: undefined, sections: undefined, chapters: outline(m).map((c) => ({ n: c.n, chapter: c.id, title: c.title, entries: c.sections.map((s) => ({ id: s.id, title: s.title, kind: s.kind, added: s.added, by: s.by, versions: s.versions.length, ...(s.project ? { project: s.project } : {}) })) })) }) : die("no such doc");
    }
    die("usage: ops doc append|stand|standing|waiting|log|snapshot|kit|list|new|start-all|board|suggest|show|edit|pdf");
  },
} satisfies Record<string, (a: Args) => void>;
