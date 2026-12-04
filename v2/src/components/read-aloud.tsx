"use client";
// Read aloud (Lannon, 3 Dec): a section of a running doc, spoken. Its sandboxed page lists its
// readable blocks (lib/doc-frame.ts: headings, paragraphs, list items, table rows as short
// sentences; no diagrams, code or pictures), each is spoken in turn by Kokoro through /api/tts,
// and the block being read is lit and kept in view. One player for the whole reader: starting a
// section stops the last. Voice and speed are kept per viewer. With no local voice it falls back
// to the browser's speech, and says so.
import { useEffect, useSyncExternalStore, type RefObject } from "react";
import { pieces } from "@/lib/speak";

type Status = "idle" | "starting" | "playing" | "paused" | "error";
type State = { sid: string | null; title: string; status: Status; at: number; of: number; engine: "kokoro" | "browser"; note: string };
type Item = { text: string; block: number; sid: string; title: string; frame: HTMLIFrameElement; n: number; of: number }; // block: its page's block to light up, -1 for the title; n of `of`: its place in its section

export const VOICES: { id: string; label: string }[] = [
  { id: "af_heart", label: "Heart (US)" }, { id: "af_bella", label: "Bella (US)" }, { id: "af_nicole", label: "Nicole (US, soft)" },
  { id: "bf_emma", label: "Emma (UK)" }, { id: "am_fenrir", label: "Fenrir (US, deep)" }, { id: "am_michael", label: "Michael (US)" },
  { id: "am_puck", label: "Puck (US)" }, { id: "bm_george", label: "George (UK, older)" }, { id: "bm_fable", label: "Fable (UK)" },
];
export const SPEEDS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

const kept = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window: this visit only */ } };

class Player {
  state: State = { sid: null, title: "", status: "idle", at: 0, of: 0, engine: "kokoro", note: "" };
  private subs = new Set<() => void>();
  private frame: HTMLIFrameElement | null = null; // the section being read
  private items: Item[] = []; // every piece queued: this section's, then the next section's once it's near
  private audio: HTMLAudioElement | null = null;
  private urls = new Map<number, Promise<string | null>>();
  private ctl = new AbortController(); // the requests in flight: aborted on Stop and a new voice, so nothing stale is made
  private next = 0; // the first piece not asked for yet
  private flying = 0;
  private playing = 0;
  private extended: HTMLElement | null = null; // the last section whose pieces were added
  private run = 0; // bumped by every start and stop: work from an earlier run stops where it is
  voice = "af_heart";
  speed = 1;

  constructor() { if (typeof window !== "undefined") { this.voice = kept("mc-read-voice", "af_heart"); this.speed = Number(kept("mc-read-speed", "1")) || 1; } }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  snap = () => this.state;
  private set(p: Partial<State>) { this.state = { ...this.state, ...p }; this.subs.forEach((f) => f()); }
  private say(m: Record<string, unknown>, frame = this.frame) { frame?.contentWindow?.postMessage({ mc: 1, ...m }, "*"); }

  /** A section's readable blocks, as its page lists them; null if its page doesn't answer (not loaded yet). */
  private blocks(frame: HTMLIFrameElement | null, wait = 3000): Promise<string[] | null> {
    return new Promise((done) => {
      if (!frame?.contentWindow) return done(null);
      const on = (e: MessageEvent) => { const m = e.data as { mc?: number; t?: string; blocks?: string[] }; if (e.source === frame.contentWindow && m?.mc && m.t === "read") { removeEventListener("message", on); done(m.blocks ?? []); } };
      addEventListener("message", on);
      this.say({ t: "read?" }, frame);
      setTimeout(() => { removeEventListener("message", on); done(null); }, wait);
    });
  }
  private add(sec: HTMLElement, frame: HTMLIFrameElement, blocks: string[]) {
    const sid = sec.id, title = sec.dataset.title ?? "";
    const its = [...pieces(title).map((text) => ({ text, block: -1 })), ...blocks.flatMap((b, i) => pieces(b).map((text) => ({ text, block: i })))];
    its.forEach((x, n) => this.items.push({ ...x, sid, title, frame, n: n + 1, of: its.length }));
    this.extended = sec;
  }
  /** The section after the last one added, on the page (deleted ones aren't drawn unless shown). */
  private after(): HTMLElement | null {
    for (let x = this.extended?.nextElementSibling; x; x = x.nextElementSibling) if (x instanceof HTMLElement && x.matches("section.dx-sec:not(.del)")) return x;
    return null;
  }

  async start(sid: string, _title: string, frame: HTMLIFrameElement | null) {
    this.stop();
    const run = ++this.run;
    // Unlocked inside the click, so the browser lets the audio that comes back later play.
    this.audio ??= new Audio();
    this.audio.src = SILENT; void this.audio.play().catch(() => {});
    const sec = frame?.closest("section.dx-sec") as HTMLElement | null;
    this.set({ sid, title: sec?.dataset.title ?? _title, status: "starting", at: 0, of: 0, engine: "kokoro", note: "" });
    const blocks = await this.blocks(frame);
    if (run !== this.run) return;
    if (!blocks || !sec || !frame) return this.set({ status: "error", note: "This section's page hasn't loaded yet: scroll to it, then press Read aloud again." });
    this.items = []; this.next = 0; this.playing = 0;
    this.add(sec, frame, blocks);
    if (!this.items.length) return this.set({ status: "error", note: "Nothing to read in this section." });
    this.frame = frame;
    this.set({ of: this.items[0].of, note: "Starting the voice…" });
    this.pump(run);
    void this.play(0, run);
  }

  /** Keeps two pieces in the making, in order, up to a dozen ahead of the one playing; near the end of what's queued, the next section's pieces join. */
  private pump(run: number) {
    if (run !== this.run || this.state.engine !== "kokoro") return;
    while (this.flying < 2 && this.next < this.items.length && this.next <= this.playing + 12) this.ask(this.next++, run);
    if (this.next >= this.items.length - 2) void this.extend(run);
  }
  private async extend(run: number) {
    const sec = this.after(), frame = sec?.querySelector("iframe") ?? null;
    if (!sec || !frame || sec === this.extended) return;
    const blocks = await this.blocks(frame, 1500); // a page further down may not have loaded: then it's added when reading gets there
    if (run !== this.run || !blocks || this.after() !== sec) return;
    this.add(sec, frame, blocks);
    this.pump(run);
  }
  private ask(k: number, run: number) {
    if (this.urls.has(k)) return;
    this.flying++;
    const p = fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, signal: this.ctl.signal, body: JSON.stringify({ text: this.items[k].text, voice: this.voice, prio: k === this.playing ? "now" : "ahead" }) })
      .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : r.status === 503 ? null : Promise.reject(new Error((await r.json().catch(() => ({}))).error ?? `the voice said ${r.status}`))))
      .finally(() => { if (run === this.run) { this.flying--; this.pump(run); } }); // a dropped run's requests count for nothing
    p.catch(() => {});
    this.urls.set(k, p);
  }

  private async play(k: number, run: number): Promise<void> {
    if (run !== this.run) return;
    this.playing = k;
    if (k >= this.items.length) {
      // The next section wasn't loaded in time: bring it into view, let its page load, then carry on.
      const sec = this.after(), frame = sec?.querySelector("iframe") ?? null;
      if (sec && frame) {
        sec.scrollIntoView({ block: "start", behavior: "smooth" });
        this.set({ note: "Opening the next section…" });
        for (let i = 0; i < 20 && run === this.run; i++) { const b = await this.blocks(frame, 500); if (b) { this.add(sec, frame, b); break; } }
        if (run === this.run && k < this.items.length) { this.pump(run); return this.play(k, run); }
      }
      this.say({ t: "say", i: -1 });
      return this.set({ status: "idle", note: "Finished." });
    }
    const it = this.items[k];
    if (it.frame !== this.frame) { this.say({ t: "say", i: -1 }); this.frame = it.frame; } // into the next section
    if (this.state.engine === "kokoro") {
      if (!this.urls.has(k)) this.ask(k, run);
      this.pump(run);
      let url: string | null;
      try { url = await this.urls.get(k)!; } catch (e) { if (run === this.run && (e as Error).name !== "AbortError") this.set({ status: "error", note: `The voice failed: ${(e as Error).message}` }); return; }
      if (run !== this.run) return;
      if (url === null) { this.set({ engine: "browser", note: "The local voice isn't available, so your browser's voice is reading." }); return this.play(k, run); }
      this.light(it);
      const a = this.audio!;
      a.src = url; a.playbackRate = this.speed; a.onended = () => void this.play(k + 1, run);
      a.onerror = () => { if (run === this.run) this.set({ status: "error", note: "That piece's audio wouldn't play." }); };
      try { await a.play(); } catch { if (run === this.run) this.set({ status: "paused", note: "Press Resume to start: the browser held the sound back." }); }
      return;
    }
    this.light(it);
    const u = new SpeechSynthesisUtterance(it.text);
    u.rate = this.speed;
    const v = speechSynthesis.getVoices().filter((x) => x.lang.startsWith("en") && !/samantha/i.test(x.name)); // not the voice he hates, if there's another
    if (v[0]) u.voice = v[0];
    u.onend = () => void this.play(k + 1, run);
    speechSynthesis.speak(u);
  }

  private light(it: Item) {
    this.say({ t: "say", i: it.block });
    this.set({ status: "playing", sid: it.sid, title: it.title, at: it.n, of: it.of, note: this.state.engine === "browser" ? this.state.note : "" });
  }

  pause() { if (this.state.status !== "playing") return; if (this.state.engine === "kokoro") this.audio?.pause(); else speechSynthesis.pause(); this.set({ status: "paused" }); }
  resume() { if (this.state.status !== "paused") return; if (this.state.engine === "kokoro") void this.audio?.play(); else speechSynthesis.resume(); this.set({ status: "playing", note: "" }); }
  private drop() {
    this.ctl.abort(); this.ctl = new AbortController();
    this.urls.forEach((p) => void p.then((u) => u && URL.revokeObjectURL(u)).catch(() => {}));
    this.urls.clear(); this.flying = 0;
  }
  stop() {
    this.run++;
    this.audio?.pause();
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    this.say({ t: "say", i: -1 });
    this.drop();
    this.frame = null; this.extended = null; this.items = [];
    if (this.state.sid) this.set({ sid: null, status: "idle", at: 0, of: 0, note: "" });
  }
  setSpeed(s: number) { this.speed = s; keep("mc-read-speed", String(s)); if (this.audio) this.audio.playbackRate = s; this.set({}); }
  setVoice(v: string) {
    this.voice = v; keep("mc-read-voice", v);
    // Made in the old voice: the rest is made again, from the piece being read.
    if (this.state.sid && this.state.engine === "kokoro" && (this.state.status === "playing" || this.state.status === "paused")) {
      const run = ++this.run, k = this.playing;
      this.audio?.pause(); this.drop(); this.next = k;
      this.pump(run); void this.play(k, run);
    } else { this.drop(); this.set({}); }
  }
  /** The page lit a block: keep it in view in the reader's pane. */
  follow(frame: HTMLIFrameElement | null, m: { top: number; h: number; of: number }) {
    if (!frame || frame !== this.frame) return;
    const pane = frame.closest(".dx-pane") as HTMLElement | null, r = frame.getBoundingClientRect();
    if (!pane) return;
    const k = m.of ? r.height / m.of : 1, y = r.top + m.top * k, p = pane.getBoundingClientRect();
    if (y < p.top + 60 || y + m.h * k > p.bottom - 80) pane.scrollBy({ top: y - p.top - p.height * 0.3, behavior: "smooth" });
  }
}

export const player = new Player();
const usePlayer = () => useSyncExternalStore(player.subscribe, player.snap, player.snap);

/** The section header's button: Read aloud, or Stop while this section is the one being read. */
export function ReadButton({ sid, title, frame }: { sid: string; title: string; frame: RefObject<HTMLIFrameElement | null> }) {
  const st = usePlayer();
  useEffect(() => {
    const on = (e: MessageEvent) => { const m = e.data as { mc?: number; t?: string; top?: number; h?: number; of?: number }; if (m?.mc && m.t === "said" && e.source === frame.current?.contentWindow) player.follow(frame.current, { top: m.top ?? 0, h: m.h ?? 0, of: m.of ?? 0 }); };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [frame]);
  const mine = st.sid === sid;
  return mine
    ? <button type="button" className="dx-read on" onClick={() => player.stop()} aria-label={`Stop reading ${title}`}>■ Stop</button>
    : <button type="button" className="dx-read" onClick={() => void player.start(sid, title, frame.current)} title="Read this section aloud">▶ Read aloud</button>;
}

/** The one player bar, at the foot of the reader while a section is being read. */
export function ReadAloudBar() {
  const st = usePlayer();
  useEffect(() => { void fetch("/api/tts").catch(() => {}); return () => player.stop(); }, []); // opening a doc wakes the voice; leaving it stops it
  if (!st.sid) return null;
  return (
    <div className="dx-readbar" role="region" aria-label="Read aloud">
      <div className="dx-readbar-t">
        <b>{st.status === "starting" ? "Starting" : st.status === "paused" ? "Paused" : st.status === "error" ? "Stopped" : "Reading"}</b>
        <span title={st.title}>{st.title}</span>
        {st.of > 0 && <em>{st.at} of {st.of}</em>}
      </div>
      {st.note && <p className="dx-readbar-n">{st.note}</p>}
      <div className="dx-readbar-c">
        {st.status === "paused" ? <button type="button" onClick={() => player.resume()}>▶ Resume</button> : <button type="button" onClick={() => player.pause()} disabled={st.status !== "playing"}>❚❚ Pause</button>}
        <button type="button" onClick={() => player.stop()}>■ Stop</button>
        <label>Speed <select value={player.speed} onChange={(e) => player.setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
        <label>Voice <select value={player.voice} onChange={(e) => player.setVoice(e.target.value)} disabled={st.engine === "browser"}>{VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
      </div>
    </div>
  );
}
