#!/usr/bin/env node
// gameplay-highlights: find the loudest, busiest moments in a gameplay recording with ffmpeg.
// Scores every half second by sound level (RMS) and on-screen motion (scene change), then picks the
// best non-overlapping windows. Optional --cut writes each window as its own MP4.
//
// usage: gameplay-highlights <video> [--count 3] [--length 20] [--cut out-dir] [--json]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STEP = 0.5; // seconds per score bucket

function args(argv) {
  const o = { count: 3, length: 20, cut: "", json: false, file: "", audioWeight: 0.6 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--count") o.count = Math.max(1, parseInt(argv[++i], 10) || 3);
    else if (a === "--length") o.length = Math.max(2, parseFloat(argv[++i]) || 20);
    else if (a === "--cut") o.cut = argv[++i] || "highlights";
    else if (a === "--audio-weight") o.audioWeight = Math.min(1, Math.max(0, parseFloat(argv[++i])));
    else if (a === "--json") o.json = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else if (!o.file) o.file = a;
  }
  return o;
}

const HELP = `gameplay-highlights <video> [options]

Finds the loudest, busiest moments in a gameplay recording (needs ffmpeg on your PATH).

  --count N         how many highlights (default 3)
  --length S        seconds per highlight (default 20)
  --cut DIR         also save each highlight as an MP4 in DIR
  --audio-weight W  0..1, how much sound counts vs motion (default 0.6)
  --json            print JSON instead of a table`;

function run(cmd, argv) {
  return new Promise((ok, bad) => {
    const p = spawn(cmd, argv, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", d => (out += d)); p.stderr.on("data", d => (err += d));
    p.on("error", e => bad(e.code === "ENOENT" ? new Error(cmd + " not found. Install ffmpeg and make sure it is on your PATH.") : e));
    p.on("close", c => (c === 0 ? ok(out) : bad(new Error(cmd + " failed:\n" + err.slice(-800)))));
  });
}

async function duration(file) {
  const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  const d = parseFloat(out);
  if (!(d > 0)) throw new Error("Couldn't read the video's length.");
  return d;
}

// sound level per bucket (dBFS RMS)
async function loudness(file, n) {
  const out = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn",
    "-af", `aresample=8000,pan=mono|c0=c0,asetnsamples=n=${8000 * STEP}:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-`,
    "-f", "null", "-"]).catch(e => { if (/does not contain any stream|matches no streams/i.test(e.message)) return ""; throw e; });
  const v = new Array(n).fill(-90);
  let t = 0;
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/pts_time:([\d.]+)/); if (m) t = parseFloat(m[1]);
    const r = line.match(/RMS_level=(-?[\d.]+|-inf)/);
    if (r) { const i = Math.floor(t / STEP); if (i < n) v[i] = r[1] === "-inf" ? -90 : Math.max(-90, parseFloat(r[1])); }
  }
  return v;
}

// on-screen change per bucket (ffmpeg scene score, 0..1), from a small low-fps copy of the video
async function motion(file, n) {
  const out = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an",
    "-vf", `fps=${2 / STEP},scale=160:-2,select='gte(scene\\,0)',metadata=print:key=lavfi.scene_score:file=-`,
    "-f", "null", "-"]);
  const v = new Array(n).fill(0);
  let t = 0;
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/pts_time:([\d.]+)/); if (m) t = parseFloat(m[1]);
    const s = line.match(/scene_score=([\d.]+)/);
    if (s) { const i = Math.floor(t / STEP); if (i < n) v[i] = Math.max(v[i], parseFloat(s[1])); }
  }
  return v;
}

const z = (a) => { const m = a.reduce((s, x) => s + x, 0) / a.length; const sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length) || 1; return a.map(x => (x - m) / sd); };

// pick the best non-overlapping windows by their average score
export function pickWindows(score, winBuckets, count) {
  const n = score.length, w = Math.min(winBuckets, n);
  const pre = [0]; for (const s of score) pre.push(pre[pre.length - 1] + s);
  const cand = [];
  for (let i = 0; i + w <= n; i++) cand.push({ i, avg: (pre[i + w] - pre[i]) / w });
  cand.sort((a, b) => b.avg - a.avg);
  const picked = [];
  for (const c of cand) {
    if (picked.length >= count) break;
    if (picked.every(p => c.i + w <= p.i || c.i >= p.i + w)) picked.push(c);
  }
  return picked.sort((a, b) => a.i - b.i);
}

export async function findHighlights(file, { count = 3, length = 20, audioWeight = 0.6 } = {}) {
  const dur = await duration(file);
  const n = Math.max(1, Math.ceil(dur / STEP));
  const [loud, move] = await Promise.all([loudness(file, n), motion(file, n)]);
  const zl = z(loud), zm = z(move);
  const raw = zl.map((x, i) => audioWeight * x + (1 - audioWeight) * zm[i]);
  // light smoothing so one spike doesn't decide everything
  const score = raw.map((_, i) => { let s = 0, k = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < n) { s += raw[j]; k++; } return s / k; });
  const len = Math.min(length, dur);
  return pickWindows(score, Math.round(len / STEP), count).map(p => {
    const start = +(p.i * STEP).toFixed(2);
    return { start, end: +Math.min(dur, start + len).toFixed(2), score: +p.avg.toFixed(3) };
  });
}

const fmt = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, "0")}`; };

async function main() {
  const o = args(process.argv.slice(2));
  if (o.help || !o.file) { console.log(HELP); process.exit(o.file || o.help ? 0 : 1); }
  if (!fs.existsSync(o.file)) { console.error("File not found: " + o.file); process.exit(1); }
  const hl = await findHighlights(o.file, o);
  if (o.cut) {
    fs.mkdirSync(o.cut, { recursive: true });
    const base = path.basename(o.file).replace(/\.[^.]+$/, "");
    for (const [k, h] of hl.entries()) {
      h.file = path.join(o.cut, `${base}-highlight-${k + 1}.mp4`);
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(h.start), "-i", o.file, "-t", String(h.end - h.start),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-movflags", "+faststart", h.file]);
    }
  }
  if (o.json) console.log(JSON.stringify(hl, null, 2));
  else hl.forEach((h, k) => console.log(`#${k + 1}  ${fmt(h.start)} - ${fmt(h.end)}  score ${h.score}${h.file ? "  -> " + h.file : ""}`));
}

const isMain = (() => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
