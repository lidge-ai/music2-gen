import assert from "node:assert/strict";
import test from "node:test";
import { Music2Error } from "../shared/index.ts";
import { cueBeats } from "./song-cues.schema.ts";
import { validateSong } from "./song.schema.ts";

function source(cues?: unknown, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return { version: 1, bpm: 120, tracks: [{ id: "kick", kind: "drums", instrument: "drums", pattern: "bd" }],
    sections: [{ id: "a", bars: 2 }, { id: "b", bars: 1 }], arrangement: [{ section: "a", repeats: 2 }, { section: "b" }],
    ...(cues === undefined ? {} : { cues }), ...extras };
}
function issues(cues: unknown, extras?: Record<string, unknown>): { path: string; message: string }[] {
  try { validateSong(source(cues, extras)); }
  catch (error) {
    assert.ok(error instanceof Music2Error);
    assert.equal(error.code, "E_SCHEMA");
    return error.details!["issues"] as { path: string; message: string }[];
  }
  return [];
}

test("absent cues stay absent and present cues resolve their beat", () => {
  assert.equal("cues" in validateSong(source()), false);
  assert.deepEqual(validateSong(source({})).cues, { markers: [], silences: [] });
  assert.deepEqual(validateSong(source({ markers: [{ id: "d", kind: "drop", bar: 3 }], silences: [{ id: "g", bar: 2, beat: 4.5, beats: 0.5 }] })).cues,
    { markers: [{ id: "d", kind: "drop", bar: 3, beat: 1 }], silences: [{ id: "g", bar: 2, beat: 4.5, beats: 0.5 }] });
});

test("positions are checked against the expanded arrangement and the meter", () => {
  // Five bars: a two-bar section twice, then one bar.
  assert.deepEqual(issues({ markers: [{ id: "end", kind: "riser", bar: 6 }] }), []);
  assert.deepEqual(issues({ markers: [{ id: "late", kind: "hit", bar: 6, beat: 1.25 }] }).map((issue) => issue.path), ["$.cues.markers[0].bar"]);
  assert.deepEqual(issues({ markers: [{ id: "x", kind: "hit", bar: 1, beat: 4.75 }] }), []);
  assert.deepEqual(issues({ markers: [{ id: "x", kind: "hit", bar: 1, beat: 5 }] }).map((issue) => issue.path), ["$.cues.markers[0].beat"]);
  assert.deepEqual(issues({ markers: [{ id: "x", kind: "hit", bar: 1, beat: 3.75 }] }, { meter: { numerator: 3, denominator: 4 } }), []);
  assert.deepEqual(issues({ markers: [{ id: "x", kind: "hit", bar: 1, beat: 4 }] }, { meter: { numerator: 3, denominator: 4 } }).map((issue) => issue.path), ["$.cues.markers[0].beat"]);
  assert.deepEqual(issues({ silences: [{ id: "g", bar: 5, beat: 3, beats: 2 }] }), []);
  assert.deepEqual(issues({ silences: [{ id: "g", bar: 5, beat: 3, beats: 2.25 }] }).map((issue) => issue.path), ["$.cues.silences[0].beats"]);
});

test("names are unique across markers and silences, and malformed fields are rejected", () => {
  assert.deepEqual(issues({ markers: [{ id: "x", kind: "hit", bar: 1 }], silences: [{ id: "x", bar: 1, beats: 1 }] }),
    [{ path: "$.cues.silences[0].id", message: "duplicate cue id: x" }]);
  for (const cues of [[], { other: [] }, { markers: [{ id: "X", kind: "hit", bar: 1 }] }, { markers: [{ id: "x", kind: "boom", bar: 1 }] },
    { markers: [{ id: "x", kind: "hit", bar: 0 }] }, { markers: [{ id: "x", kind: "hit", bar: 1, beat: 1.1 }] },
    { markers: [{ id: "x", kind: "hit", bar: 1, atS: 0 }] }, { silences: [{ id: "x", bar: 1 }] },
    { silences: [{ id: "x", bar: 1, beats: 0 }] }]) assert.equal(issues(cues).length > 0, true, JSON.stringify(cues));
});

test("cueBeats counts quarter beats from the first downbeat", () => {
  assert.equal(cueBeats(4, { bar: 1 }), 0);
  assert.equal(cueBeats(4, { bar: 3, beat: 2.5 }), 9.5);
  assert.equal(cueBeats(3, { bar: 3, beat: 1 }), 6);
});
