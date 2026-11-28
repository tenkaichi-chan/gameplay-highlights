# gameplay-highlights

Find the **loudest, busiest moments** in a long gameplay recording or stream VOD, and optionally cut them out as separate clips. It's one small Node script with no dependencies. It needs only [ffmpeg](https://ffmpeg.org) on your PATH.

```bash
npx github:tenkaichi-chan/gameplay-highlights my-session.mp4
```
```
#1  0:59.0 - 1:14.0  score 0.4
#2  1:15.0 - 1:30.0  score 0.41
#3  1:39.0 - 1:54.0  score 0.376
```

## How it works

1. It splits the video into half-second steps.
2. For each step it measures two things:
   - **sound level** (RMS loudness): shouting, explosions, the crowd;
   - **on-screen change** (ffmpeg's scene score): fights, fast camera, effects.
3. It standardises both scores, mixes them (60% sound and 40% motion by default) and smooths them a little.
4. It returns the best windows of your chosen length, and they never overlap.

It runs fast because the video is analysed at low resolution. A 4-minute 720p recording takes about 4 seconds.

## Options

| Option | What it does |
|---|---|
| `--count N` | How many highlights to return (default 3) |
| `--length S` | Seconds per highlight (default 20) |
| `--cut DIR` | Also save each highlight as an MP4 in `DIR` (H.264 + AAC) |
| `--audio-weight W` | 0 to 1: how much sound counts compared with motion (default 0.6). Use a lower value for games with constant music |
| `--json` | Print JSON (`start`, `end`, `score`, `file`) instead of a table |

```bash
# 5 clips of 30 s each, saved to ./highlights
npx github:tenkaichi-chan/gameplay-highlights stream.mp4 --count 5 --length 30 --cut highlights
```

## Use it from code

```js
import { findHighlights } from "gameplay-highlights";
const hl = await findHighlights("stream.mp4", { count: 3, length: 20 });
// [{ start: 59, end: 79, score: 0.4 }, ...]
```

## Test

```bash
node test/check.mjs [optional-real-video.mp4]
```
The test builds its own clips with ffmpeg. It checks that a loud burst gets found and that videos with no sound still work.

## Limits

- "Loud and busy" is a good guess for action games, but it can't know what is *funny* or meaningful. Always check the clips.
- Games with constant loud music: lower `--audio-weight`.

## Credits

This is the scoring idea behind [ReelMyGame](https://reelmygame.pages.dev), a free browser tool that turns gameplay recordings into vertical, captioned Shorts.

## Licence

MIT
