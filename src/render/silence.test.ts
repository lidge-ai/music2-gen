import assert from "node:assert/strict";
import test from "node:test";
import { createStereo } from "../audio-io/index.ts";
import type { StereoBuffer } from "../audio-io/index.ts";
import { planStems } from "../export/index.ts";
import { buildTimeline, validateSong } from "../song/index.ts";
import type { Song, SongCues } from "../song/index.ts";
import { renderSong } from "./render.tool.ts";
import { muteSilences } from "./silence.tool.ts";

const RATE = 44100;
// 120 BPM: a beat is 22050 frames and a bar 88200.
const BEAT = RATE / 2;
const BAR = 4 * BEAT;
const RAMP = Math.round(RATE * 0.005);

function fixture(cues?: SongCues, extras: Partial<Song> = {}): Song {
  return { version: 1, bpm: 120, tailSeconds: 1, tracks: [
    { id: "kick", kind: "drums", instrument: "drums", pattern: "bd bd bd bd", gain: -6 },
    { id: "lead", kind: "notes", instrument: "lead", pattern: "c4 e4 g4 c5", gain: -9, sends: { reverb: 0.5, delay: 0.5 } },
  ], sections: [{ id: "one", bars: 1 }], arrangement: [{ section: "one", repeats: 4 }], ...(cues ? { cues } : {}), ...extras };
}
const render = (song: Song, options = {}) => renderSong(validateSong(song), "song.json", options);
const peak = (audio: StereoBuffer, from: number, to: number): number => {
  let value = 0;
  for (let i = from; i < to; i++) value = Math.max(value, Math.abs(audio.left[i]!), Math.abs(audio.right[i]!));
  return value;
};
const gap: SongCues = { silences: [{ id: "gap", bar: 2, beat: 3, beats: 2 }] };
const START = BAR + 2 * BEAT;
const END = 2 * BAR;

test("the envelope is one outside the window, zero inside, and ramps within it", () => {
  const audio = createStereo(RATE, 3 * BAR);
  audio.left.fill(1); audio.right.fill(-1);
  muteSilences(audio, { silences: [{ id: "g", bar: 1, beat: 2, beats: 1 }], meter: 4, bpm: 120, startSeconds: 0, bodyFrames: 2 * BAR, loop: false });
  assert.equal(audio.left[BEAT - 1], 1);
  assert.equal(audio.left[2 * BEAT], 1);
  assert.equal(peak(audio, BEAT + RAMP, 2 * BEAT - RAMP), 0);
  let step = 0;
  for (let i = BEAT; i <= 2 * BEAT; i++) step = Math.max(step, Math.abs(audio.left[i]! - audio.left[i - 1]!));
  assert.ok(step < 0.01, `largest step ${step}`);
  assert.deepEqual([...audio.right.subarray(0, 3 * BEAT)], [...audio.left.subarray(0, 3 * BEAT)].map((sample) => -sample));
});

test("a silence reaching the last bar line holds through the tail, except in a loop", () => {
  const window = { silences: [{ id: "g", bar: 2, beat: 4, beats: 1 }], meter: 4, bpm: 120, startSeconds: 0, bodyFrames: 2 * BAR };
  const once = createStereo(RATE, 3 * BAR); once.left.fill(1);
  muteSilences(once, { ...window, loop: false });
  assert.equal(peak(once, 2 * BAR - BEAT + RAMP, 3 * BAR), 0);
  const loop = createStereo(RATE, 2 * BAR); loop.left.fill(1);
  muteSilences(loop, { ...window, loop: true });
  assert.equal(peak(loop, 2 * BAR - BEAT + RAMP, 2 * BAR - RAMP), 0);
  assert.ok(loop.left[2 * BAR - 1]! > 0.99);
});

test("render mutes notes and effect returns, and leaves the pre-master outside the window untouched", async () => {
  const plain = await render(fixture(), { premaster: true });
  const cut = await render(fixture(gap), { premaster: true });
  assert.ok(peak(plain.premaster!, START + RAMP, END - RAMP) > 0.05);
  assert.equal(peak(cut.audio, START + RAMP, END - RAMP), 0);
  assert.deepEqual(cut.premaster!.left.subarray(0, START), plain.premaster!.left.subarray(0, START));
  assert.deepEqual(cut.premaster!.left.subarray(END), plain.premaster!.left.subarray(END));
});

test("markers and an empty cue list do not change a sample", async () => {
  const plain = await render(fixture());
  for (const cues of [{}, { silences: [] }, { markers: [{ id: "d", kind: "drop" as const, bar: 2 }] }]) {
    const other = await render(fixture(cues));
    assert.deepEqual(other.audio, plain.audio);
  }
});

test("master inserts cannot ring into the window", async () => {
  const cut = await render(fixture(gap, { master: { fx: [{ type: "eq", lowGainDb: 6 }, { type: "compressor" }] } }));
  assert.equal(peak(cut.audio, START + RAMP, END - RAMP), 0);
});

test("bar crops place the window by song time and clip it to the crop", async () => {
  const inside = await render(fixture(gap), { bars: { start: 1, end: 3 } });
  assert.equal(peak(inside.audio, START - BAR + RAMP, END - BAR - RAMP), 0);
  assert.ok(peak(inside.audio, 0, BEAT) > 0.05);
  assert.ok(peak(inside.audio, END - BAR, END - BAR + BEAT) > 0.05);
  const before = await render(fixture(gap), { bars: { start: 0, end: 1 } });
  assert.deepEqual(before.audio, (await render(fixture(), { bars: { start: 0, end: 1 } })).audio);
  const straddling: SongCues = { silences: [{ id: "gap", bar: 1, beat: 4, beats: 2 }] };
  const late = await render(fixture(straddling), { bars: { start: 1, end: 2 } });
  assert.equal(peak(late.audio, 0, BEAT - RAMP), 0);
  assert.ok(peak(late.audio, BEAT, 2 * BEAT) > 0.05);
});

test("a crop with automated sends applies each ramp once and still sums", async () => {
  const song = fixture(gap);
  song.tracks[1]!.automation = [{ target: "send.reverb", points: [{ at: 0, value: 0.2 }, { at: 16, value: 0.8 }] }];
  const full = await render(song, { stems: true, returns: true, premaster: true });
  const crop = await render(song, { stems: true, returns: true, premaster: true, bars: { start: 1, end: 3 } });
  for (let i = START; i < START + RAMP; i++) {
    assert.ok(Math.abs(crop.returns!.reverb!.left[i - BAR]! - full.returns!.reverb!.left[i]!) < 1e-6, `frame ${i}`);
  }
});

test("stems and returns still sum to the pre-master, for songs, crops and loops", async () => {
  for (const [extras, bars] of [[{}, undefined], [{}, { start: 1, end: 3 }], [{ loop: true }, undefined]] as const) {
    const song = validateSong(fixture(gap, extras));
    const result = await renderSong(song, "song.json", { stems: true, returns: true, premaster: true, ...(bars ? { bars } : {}) });
    // planStems proves the 1e-6 sum at every frame and throws otherwise.
    planStems(song, buildTimeline(song), result, { bits: 24, includeMaster: true, includePremaster: true, ...(bars ? { bars } : {}) });
    const offset = (bars?.start ?? 0) * BAR;
    for (const part of [...result.stems.map((stem) => stem.audio), result.returns!.reverb!, result.returns!.delay!]) {
      assert.equal(peak(part, START - offset + RAMP, END - offset - RAMP), 0);
    }
  }
});

test("a loop mutes the tail that wraps onto its first bar", async () => {
  const wrapped: SongCues = { silences: [{ id: "gap", bar: 1, beats: 1 }] };
  const result = await render(fixture(wrapped, { loop: true }));
  assert.equal(result.audio.left.length, 4 * BAR);
  assert.equal(peak(result.audio, RAMP, BEAT - RAMP), 0);
});

test("touching and overlapping silences stay silent across their join", () => {
  for (const second of [{ id: "b", bar: 1, beat: 3, beats: 1 }, { id: "b", bar: 1, beat: 2.5, beats: 1.5 }]) {
    const audio = createStereo(RATE, 2 * BAR); audio.left.fill(1);
    // Listed out of order on purpose.
    muteSilences(audio, { silences: [second, { id: "a", bar: 1, beat: 2, beats: 1 }], meter: 4, bpm: 120, startSeconds: 0, bodyFrames: 2 * BAR, loop: false });
    assert.equal(peak(audio, BEAT + RAMP, 3 * BEAT - RAMP), 0);
    assert.equal(audio.left[BEAT - 1], 1); assert.equal(audio.left[3 * BEAT], 1);
  }
});
