// Read aloud's voice (Lannon, 3 Dec): Kokoro-82M (Apache-2.0) on this Mac, offline once its model is
// downloaded, in its own process so speaking never slows the app. The app's /api/tts starts it on first
// use and talks to it on 127.0.0.1 only. One paragraph at a time, in order, each cached as a WAV under
// ~/.ops/tts/cache by voice and text, so a section heard once plays again at once. It exits after
// 30 quiet minutes to give its memory back; the next Play starts it again.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.MC_TTS_PORT || 3019);
const HOME = path.join(process.env.OPS_HOME || path.join(os.homedir(), ".ops"), "tts");
const CACHE = path.join(HOME, "cache");
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const IDLE_MS = 30 * 60_000;
fs.mkdirSync(CACHE, { recursive: true });

const { env } = await import("@huggingface/transformers");
env.cacheDir = path.join(HOME, "models"); // the model lives beside the cache, not inside node_modules
const { KokoroTTS } = await import("kokoro-js");

let tts = null, loading = null, failed = null, last = Date.now();
const load = () => (loading ??= KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "cpu" })
  .then((t) => { tts = t; console.log(`tts: ${MODEL} ready`); return t; })
  .catch((e) => { failed = String(e?.message ?? e); console.error(`tts: load failed: ${failed}`); loading = null; throw e; }));

// One synthesis at a time (the CPU is shared with everything else on the Mac), the piece being
// waited for first: "now" before "ahead". A piece whose page stopped asking (Stop, a new voice) is
// never made, so the next section doesn't wait behind the last one's leftovers (4 Dec).
const PRIO = { now: 0, ahead: 1 };
const queue = []; // { file, text, voice, prio, gone(), waiters: [{ ok, no }] }
let busy = false;
function make(file, text, voice, prio, gone) {
  return new Promise((ok, no) => {
    const same = queue.find((j) => j.file === file);
    if (same) { same.waiters.push({ ok, no }); same.prio = Math.min(same.prio, prio); same.gones.push(gone); return; }
    queue.push({ file, text, voice, prio, gones: [gone], waiters: [{ ok, no }], at: queue.length ? queue.at(-1).at + 1 : 0 });
    void work();
  });
}
async function work() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      await new Promise((r) => setImmediate(r)); // let new requests and closed ones in before choosing: the piece being waited for goes first
      queue.sort((a, b) => a.prio - b.prio || a.at - b.at);
      const j = queue.shift();
      if (j.gones.every((g) => g())) { j.waiters.forEach((w) => w.no(new Error("nobody is waiting"))); continue; }
      try {
        if (!fs.existsSync(j.file)) {
          const t = tts ?? (await load());
          if (!t.voices[j.voice]) throw new Error(`no voice ${j.voice}`);
          const audio = await t.generate(j.text, { voice: j.voice, speed: 1 }); // speed is the player's: one file serves every speed
          const tmp = `${j.file}.${process.pid}.tmp`;
          await audio.save(tmp);
          fs.renameSync(tmp, j.file);
        }
        j.waiters.forEach((w) => w.ok());
      } catch (e) { j.waiters.forEach((w) => w.no(e)); }
    }
  } finally { busy = false; }
}

const keyOf = (voice, text) => createHash("sha1").update(`${MODEL}\n${voice}\n${text}`).digest("hex");
const body = (req) => new Promise((ok, no) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 64_000) no(new Error("too long")); }); req.on("end", () => ok(b)); req.on("error", no); });
const json = (res, code, v) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };

const server = createServer(async (req, res) => {
  last = Date.now();
  try {
    if (req.method === "GET" && req.url === "/health") {
      const voices = tts ? Object.entries(tts.voices).map(([id, v]) => ({ id, name: v.name, language: v.language, gender: v.gender, grade: v.overallGrade })) : [];
      return json(res, 200, { ok: !!tts, loading: !tts && !!loading, failed, voices });
    }
    if (req.method === "POST" && req.url === "/speak") {
      const { text, voice = "af_heart", prio = "now" } = JSON.parse(await body(req));
      const say = String(text ?? "").trim().slice(0, 2000);
      if (!say) return json(res, 400, { error: "nothing to say" });
      const file = path.join(CACHE, `${keyOf(voice, say)}.wav`);
      if (!fs.existsSync(file)) {
        let gone = false;
        res.on("close", () => { gone = !res.writableFinished; });
        await make(file, say, voice, PRIO[prio] ?? 0, () => gone);
      }
      const wav = fs.readFileSync(file);
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length, "Cache-Control": "private, max-age=86400" });
      return res.end(wav);
    }
    json(res, 404, { error: "not here" });
  } catch (e) {
    json(res, 500, { error: String(e?.message ?? e) });
  }
});

server.on("error", (e) => { if (e.code === "EADDRINUSE") { console.log(`tts: already running on :${PORT}`); process.exit(0); } throw e; });
server.listen(PORT, "127.0.0.1", () => { console.log(`tts: listening on 127.0.0.1:${PORT}`); load().catch(() => {}); });
setInterval(() => { if (Date.now() - last > IDLE_MS) { console.log("tts: quiet for 30 minutes, exiting"); process.exit(0); } }, 60_000).unref();
