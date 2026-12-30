import assert from "node:assert/strict";
import test from "node:test";
import { parseCueSheet } from "./cue-sheet.schema.ts";
import { accentTrack } from "./score-accents.tool.ts";

const sheet = (markers: object[], role = "verse") => parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 120, bars: 12,
  sections: [{ id: "a", role: "intro", bar: 1, bars: 3 }, { id: "b", role, bar: 4, bars: 5 }, { id: "c", role: "hook", bar: 9, bars: 4 }], markers });
const track = (markers: object[], role?: string) => accentTrack({ sheet: sheet(markers, role), rootMidi: 57, resolveBeat: 44, gain: -3 });

test("risers cross section lines and end exactly on their marker", () => {
  const { track: cues } = track([{ id: "r", kind: "riser", bar: 4, beat: 2.5 }]);
  const riser = cues.notes!.filter((note) => note.sample!.includes("riser"));
  assert.equal(riser.length, 2);
  for (const note of riser) { assert.equal(note.start, 5.5); assert.equal(note.start + note.length, 13.5); }
  const build = track([{ id: "r", kind: "riser", bar: 9 }], "build").track.notes!.find((note) => note.sample === "riser")!;
  assert.deepEqual([build.start, build.length], [16, 16]);
});

test("a riser starts after an earlier drop, and one with no room is reported", () => {
  const { track: cues } = track([{ id: "d", kind: "drop", bar: 8 }, { id: "r", kind: "riser", bar: 9 }]);
  assert.equal(cues.notes!.find((note) => note.sample === "riser")!.start, 28);
  assert.deepEqual(track([{ id: "r", kind: "riser", bar: 1 }]).warnings, ["RISER_NO_ROOM:r: nothing plays before its position"]);
});

test("hits, drops and the ending each strike on their beat, and ring out before the end", () => {
  const { track: cues, warnings } = track([{ id: "h", kind: "hit", bar: 2, beat: 3.25 }, { id: "d", kind: "drop", bar: 9 }, { id: "e", kind: "hit", bar: 13 }]);
  assert.deepEqual(cues.notes!.map((note) => [note.start, note.sample]), [[6.25, "impact:1"], [32, "impact"], [32, "subdrop"], [44, "impact:2"]]);
  assert.deepEqual(warnings, ["MARKER_AT_END:e: the song ends here, so no sound can start"]);
  assert.equal(cues.params!["impactDecay"], 1.5);
  assert.equal(cues.automation, undefined);
  // A late strike keeps the shared decay and closes the fader instead.
  const late = track([{ id: "h", kind: "hit", bar: 12, beat: 4 }]).track;
  assert.equal(late.params!["impactDecay"], 1.5);
  assert.deepEqual(late.automation, [{ target: "gain", points: [{ at: 0, value: -3 }, { at: 47.25, value: -3 }, { at: 48, value: -60 }] }]);
  const shared = track([{ id: "h", kind: "hit", bar: 12 }]).track.notes!;
  assert.deepEqual(shared.map((note) => note.sample), ["impact:1"]);
});
