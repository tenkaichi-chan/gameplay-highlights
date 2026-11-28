// Self-test: node test/check.mjs [some-video.mp4]
// Needs ffmpeg on your PATH. Makes its own test clips in test/ (git-ignored).
import { spawnSync } from "node:child_process";
import { pickWindows, findHighlights } from "../index.mjs";

const fail = (m) => { console.error("FAIL:", m); process.exit(1); };
const ff = (a) => { const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...a]); if (r.status !== 0) fail("ffmpeg: " + r.stderr); };

// 1) window picking: best average first, never overlapping
const w = pickWindows([0, 0, 5, 5, 5, 0, 0, 0, 9, 9, 0, 0], 2, 2).map(x => x.i);
if (!(w.includes(8) && (w.includes(2) || w.includes(3)))) fail("pickWindows " + JSON.stringify(w));
console.log("ok  pickWindows", w);

// 2) a loud burst in the middle of a quiet clip must win
ff(["-f", "lavfi", "-i", "color=c=gray:s=320x240:r=15:d=12",
    "-f", "lavfi", "-i", "sine=f=440:d=12",
    "-filter_complex", "[1:a]volume='if(between(t,7,9),1,0.02)':eval=frame[a]",
    "-map", "0:v", "-map", "[a]", "-pix_fmt", "yuv420p", "-c:a", "aac", "test/burst.mp4"]);
const [b] = await findHighlights("test/burst.mp4", { count: 1, length: 2 });
if (!(b.start >= 6 && b.start <= 8)) fail("loud burst not found, got " + JSON.stringify(b));
console.log("ok  loud burst found at", b.start + "s");

// 3) a video with no sound still works (motion only)
ff(["-f", "lavfi", "-i", "testsrc=d=6:s=320x240:r=15", "-pix_fmt", "yuv420p", "test/silent.mp4"]);
const s = await findHighlights("test/silent.mp4", { count: 1, length: 3 });
if (s.length !== 1) fail("silent video");
console.log("ok  silent video", s[0]);

// 4) optional: a real recording
if (process.argv[2]) console.log("real video:", await findHighlights(process.argv[2], { count: 3, length: 15 }));
console.log("all tests passed");
