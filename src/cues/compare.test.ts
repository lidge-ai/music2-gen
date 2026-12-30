import assert from "node:assert/strict";
import test from "node:test";
import { compareCueSheets } from "./compare.tool.ts";
import { parseCueSheet, withSeconds } from "./cue-sheet.schema.ts";
import type { CueSheet } from "./cue-sheet.schema.ts";

const planned = (): CueSheet => parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 120, bars: 6,
  sections: [{ id: "a", role: "intro", bar: 1, bars: 2 }, { id: "b", role: "build", bar: 3, bars: 2 }, { id: "c", role: "hook", bar: 5, bars: 2 }],
  markers: [{ id: "drop", kind: "drop", bar: 5 }], silences: [{ id: "gap", bar: 4, beat: 4, beats: 1 }] });

test("equal sheets match whatever their derived seconds and source say", () => {
  assert.deepEqual(compareCueSheets(planned(), { ...withSeconds(planned()), source: { tool: "music2", version: "1" } }), []);
});

test("a longer section is one change plus the total, not a cascade", () => {
  const actual = planned();
  actual.sections[1]!.bars = 3; actual.sections[2]!.bar = 6; actual.bars = 7;
  assert.deepEqual(compareCueSheets(planned(), actual), [{ path: "bars", planned: 6, actual: 7 }, { path: "sections.b.bars", planned: 2, actual: 3 }]);
});

test("moved, missing, extra and reordered items are named by id", () => {
  const moved = planned(); moved.markers[0]!.beat = 2.5; moved.silences[0]!.beats = 0.5; moved.bpm = 121;
  assert.deepEqual(compareCueSheets(planned(), moved), [{ path: "bpm", planned: 120, actual: 121 },
    { path: "markers.drop.beat", planned: 1, actual: 2.5 }, { path: "silences.gap.beats", planned: 1, actual: 0.5 }]);
  const swapped = planned(); swapped.markers[0]!.id = "other";
  assert.deepEqual(compareCueSheets(planned(), swapped), [{ path: "markers.drop", planned: "drop", actual: null }, { path: "markers.other", planned: null, actual: "other" }]);
  const reordered = planned(); reordered.sections.reverse();
  assert.deepEqual(compareCueSheets(planned(), reordered), [{ path: "sections", planned: "a b c", actual: "c b a" }]);
});

test("a sheet that repeats a section id matches a song that replays the section", () => {
  const parts = (...sections: [string, number][]): CueSheet => {
    let bar = 1;
    const list = sections.map(([id, bars]) => { const entry = { id, role: "verse", bar, bars }; bar += bars; return entry; });
    return parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 120, bars: bar - 1, sections: list });
  };
  assert.deepEqual(compareCueSheets(parts(["a", 4], ["b", 4], ["a", 4]), parts(["a", 4], ["b", 4], ["a-2", 4])), []);
  assert.deepEqual(compareCueSheets(parts(["a", 4], ["b", 4], ["a", 2]), parts(["a", 4], ["b", 4], ["a-2", 4])),
    [{ path: "bars", planned: 10, actual: 12 }, { path: "sections.a-2.bars", planned: 2, actual: 4 }]);
});
