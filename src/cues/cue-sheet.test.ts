import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Music2Error, packageRoot } from "../shared/index.ts";
import { CUE_SHEET_JSON_SCHEMA, cueSeconds, dropWindows, parseCueSheet, withSeconds } from "./cue-sheet.schema.ts";

const sheet = (extras: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: "cue-sheet", version: 1, bpm: 124, bars: 4,
  sections: [{ id: "a", role: "intro", bar: 1, bars: 1 }, { id: "b", role: "hook", bar: 2, bars: 3 }], ...extras });
function paths(value: unknown): string[] {
  try { parseCueSheet(value); }
  catch (error) {
    assert.ok(error instanceof Music2Error);
    assert.equal(error.code, "E_SCHEMA");
    return (error.details!["issues"] as { path: string }[]).map((issue) => issue.path);
  }
  return [];
}

test("the runtime schema equals the published contract file", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(CUE_SHEET_JSON_SCHEMA)), JSON.parse(readFileSync(join(packageRoot(), "schema/cue-sheet.v1.json"), "utf8")));
});

test("defaults are filled and the input is not modified", () => {
  const input = sheet({ markers: [{ id: "m", kind: "hit", bar: 2 }], silences: [{ id: "s", bar: 1, beats: 1 }] });
  const copy = structuredClone(input);
  const parsed = parseCueSheet(input);
  assert.deepEqual(input, copy);
  assert.equal(parsed.meter, 4); assert.equal(parsed.offset, 0);
  assert.equal(parsed.markers[0]!.beat, 1); assert.equal(parsed.silences[0]!.beat, 1);
  assert.deepEqual(parseCueSheet(sheet()).markers, []);
});

test("relational rules name the failing field", () => {
  assert.deepEqual(paths(sheet({ bars: 5 })), ["$.bars"]);
  assert.deepEqual(paths(sheet({ sections: [{ id: "a", role: "intro", bar: 1, bars: 1 }, { id: "b", role: "hook", bar: 3, bars: 2 }] })), ["$.sections[1].bar"]);
  assert.deepEqual(paths(sheet({ markers: [{ id: "m", kind: "hit", bar: 5 }] })), []);
  assert.deepEqual(paths(sheet({ markers: [{ id: "m", kind: "hit", bar: 5, beat: 2 }] })), ["$.markers[0].bar"]);
  assert.deepEqual(paths(sheet({ meter: 3, markers: [{ id: "m", kind: "hit", bar: 1, beat: 4 }] })), ["$.markers[0].beat"]);
  assert.deepEqual(paths(sheet({ silences: [{ id: "s", bar: 4, beat: 4, beats: 1.25 }] })), ["$.silences[0].beats"]);
  assert.deepEqual(paths(sheet({ markers: [{ id: "m", kind: "hit", bar: 1 }], silences: [{ id: "m", bar: 1, beats: 1 }] })), ["$.silences[0].id"]);
});

test("shape errors are refused", () => {
  for (const extras of [{ kind: "song" }, { version: 2 }, { bpm: 39 }, { extra: 1 }, { durationS: 0 }, { sections: [] },
    { markers: [{ id: "m", kind: "hit", bar: 1, beat: 1.3 }] }, { source: { tool: "other", version: "1" } }]) {
    assert.equal(paths(sheet(extras)).length > 0, true, JSON.stringify(extras));
  }
  assert.ok(paths(null).length > 0);
});

test("seconds are derived from the grid, rounded, and replace whatever the file claimed", () => {
  const filled = withSeconds(parseCueSheet(sheet({ offset: 0.5, durationS: 99, markers: [{ id: "m", kind: "drop", bar: 2, beat: 2.5, atS: 42 }],
    silences: [{ id: "s", bar: 1, beat: 4, beats: 1 }] })));
  assert.equal(filled.durationS, 8.241935);
  assert.equal(filled.sections[1]!.startS, 2.435484);
  assert.equal(filled.markers[0]!.atS, 3.16129);
  assert.equal(filled.silences[0]!.endS, filled.sections[1]!.startS);
  assert.equal(cueSeconds({ bpm: 60, meter: 3, offset: 1 }, 2, 2), 5);
});

test("drop windows take a bar each side, skip a leading silence and stop at neighbours", () => {
  const base = { meter: 4, bars: 8, markers: [], silences: [] };
  assert.deepEqual(dropWindows(base, { bar: 3, beat: 1 }), { at: 8, before: { from: 4, to: 8 }, after: { from: 8, to: 12 } });
  assert.deepEqual(dropWindows({ ...base, silences: [{ id: "s", bar: 2, beat: 3, beats: 2 }] }, { bar: 3, beat: 1 }).before, { from: 2, to: 6 });
  assert.equal(dropWindows(base, { bar: 1, beat: 1 }).before, null);
  assert.equal(dropWindows(base, { bar: 9, beat: 1 }).after, null);
  const pair = { ...base, markers: [{ id: "x", kind: "drop" as const, bar: 3, beat: 1 }, { id: "y", kind: "drop" as const, bar: 4, beat: 1 }] };
  assert.deepEqual(dropWindows(pair, pair.markers[0]!).after, { from: 8, to: 10 });
  assert.deepEqual(dropWindows(pair, pair.markers[1]!).before, { from: 10, to: 12 });
});
