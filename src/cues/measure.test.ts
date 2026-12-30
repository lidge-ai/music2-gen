import assert from "node:assert/strict";
import test from "node:test";
import { createStereo } from "../audio-io/index.ts";
import type { StereoBuffer } from "../audio-io/index.ts";
import { parseCueSheet } from "./cue-sheet.schema.ts";
import { measureCues } from "./measure.tool.ts";

const RATE = 44100;
const BEAT = RATE / 2;
const sheet = parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 120, bars: 4,
  sections: [{ id: "a", role: "build", bar: 1, bars: 2 }, { id: "b", role: "hook", bar: 3, bars: 2 }],
  markers: [{ id: "tap", kind: "hit", bar: 1, beat: 3 }, { id: "drop", kind: "drop", bar: 3 }, { id: "rise", kind: "riser", bar: 3 }],
  silences: [{ id: "gap", bar: 2, beat: 4, beats: 1 }] });

/** Decaying tones at given beats: a hand-made mix with known timing and level. */
function mix(strikes: { beat: number; level: number; hz?: number }[], beats = 16): StereoBuffer {
  const audio = createStereo(RATE, beats * BEAT);
  for (const { beat, level, hz = 220 } of strikes) {
    const start = Math.round(beat * BEAT);
    for (let i = 0; i < BEAT / 2 && start + i < audio.left.length; i++) {
      audio.left[start + i]! += level * Math.sin(2 * Math.PI * hz * i / RATE) * Math.exp(-i / 6000);
    }
  }
  audio.right.set(audio.left);
  return audio;
}
const quiet = [0, 2, 4, 5, 6].map((beat) => ({ beat, level: 0.1 }));
const loud = [8, 9, 10, 11, 12, 13].map((beat) => ({ beat, level: 0.5 }));

test("a matching mix passes every check, and risers are not measured", () => {
  const report = measureCues(sheet, mix([...quiet, ...loud]));
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.deepEqual(report.accents.map((accent) => accent.id), ["tap", "drop"]);
  assert.ok(report.accents.every((accent) => Math.abs(accent.offsetMs!) < 5));
  assert.ok(Math.abs(report.accents[1]!.liftDb! - 14) < 2, String(report.accents[1]!.liftDb));
  assert.equal("liftDb" in report.accents[0]!, false);
  assert.deepEqual({ ...report.silences[0]!, dbfs: 0 }, { id: "gap", startS: 3.5, endS: 4, dbfs: 0, quiet: true });
});

test("sound inside a silence, a late hit and a flat drop each fail on their own", () => {
  const noisy = measureCues(sheet, mix([...quiet, { beat: 7.25, level: 0.1 }, ...loud]));
  assert.equal(noisy.ok, false); assert.equal(noisy.silences[0]!.quiet, false);
  assert.ok(noisy.accents.every((accent) => accent.heard));
  const lateStrikes = [{ beat: 0, level: 0.1 }, { beat: 2.2, level: 0.1 }, { beat: 4, level: 0.1 }, ...loud];
  const late = measureCues(sheet, mix(lateStrikes));
  assert.equal(late.accents[0]!.heard, false);
  assert.ok(Math.abs(late.accents[0]!.offsetMs! - 100) < 5);
  assert.equal(measureCues(sheet, mix(lateStrikes), 120).accents[0]!.heard, true);
  const flat = measureCues(sheet, mix([...[0, 2, 3, 4, 5, 6].map((beat) => ({ beat, level: 0.5 })), ...loud]));
  assert.equal(flat.ok, false); assert.equal(flat.accents[1]!.heard, true); assert.equal(flat.accents[1]!.lifted, false);
});

test("a brighter bar lifts a drop that is not louder", () => {
  const bright = measureCues(sheet, mix([...[0, 2, 3, 4, 5, 6].map((beat) => ({ beat, level: 0.5 })), ...loud.map((hit) => ({ ...hit, level: 0.4, hz: 4000 }))]));
  const drop = bright.accents[1]!;
  assert.ok(drop.liftDb! < 1 && drop.brightnessLiftDb! > 3 && drop.lifted, JSON.stringify(drop));
});

test("a short file fails, a tail does not, and edges without audio are skipped", () => {
  const short = measureCues(sheet, mix([...quiet, ...loud], 15));
  assert.equal(short.longEnough, false); assert.equal(short.ok, false);
  assert.equal(measureCues(sheet, mix([...quiet, ...loud], 18)).ok, true);
  const missing = measureCues(sheet, mix(quiet, 6));
  assert.equal(missing.silences[0]!.dbfs, null); assert.equal(missing.accents[1]!.nearestS, null);
  const edges = parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 120, bars: 4, sections: [{ id: "a", role: "hook", bar: 1, bars: 4 }],
    markers: [{ id: "first", kind: "drop", bar: 1 }, { id: "last", kind: "hit", bar: 5 }] });
  const report = measureCues(edges, mix([...quiet, ...loud]));
  assert.deepEqual(report.skipped.map((entry) => entry.id), ["first", "last"]);
  assert.deepEqual(report.accents.map((accent) => [accent.id, accent.heard]), [["first", true]]);
  assert.equal(report.ok, true);
});

test("a click where two silences meet is measured, while outer ramps are left out", () => {
  const pair = parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 120, bars: 4, sections: [{ id: "a", role: "hook", bar: 1, bars: 4 }],
    silences: [{ id: "one", bar: 2, beat: 3, beats: 1 }, { id: "two", bar: 2, beat: 4, beats: 1 }] });
  const audio = mix([...quiet.slice(0, 4), ...loud]);
  assert.equal(measureCues(pair, audio).ok, true);
  for (let i = -220; i < 220; i++) audio.left[7 * BEAT + i] = 0.5;
  assert.deepEqual(measureCues(pair, audio).silences.map((gap) => gap.quiet), [false, false]);
});
