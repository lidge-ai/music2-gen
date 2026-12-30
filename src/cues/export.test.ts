import assert from "node:assert/strict";
import test from "node:test";
import { validateSong } from "../song/index.ts";
import { parseCueSheet } from "./cue-sheet.schema.ts";
import { exportCueSheet } from "./export.tool.ts";

const song = (extras: Record<string, unknown> = {}) => validateSong({ version: 1, bpm: 100,
  tracks: [{ id: "kick", kind: "drums", instrument: "drums", pattern: "bd" }],
  sections: [{ id: "verse", bars: 2, role: "verse" }, { id: "hook", bars: 1, role: "hook" }],
  arrangement: [{ section: "verse" }, { section: "hook", repeats: 2 }, { section: "verse" }], ...extras });

test("placements become sections, and repeats are numbered", () => {
  const { sheet, warnings } = exportCueSheet(song(), { file: "a.json", sha256: "0".repeat(64) });
  assert.deepEqual(sheet.sections.map(({ id, role, bar, bars }) => [id, role, bar, bars]),
    [["verse", "verse", 1, 2], ["hook", "hook", 3, 1], ["hook-2", "hook", 4, 1], ["verse-2", "verse", 5, 2]]);
  assert.equal(sheet.bars, 6); assert.equal(sheet.offset, 0); assert.equal(sheet.durationS, 14.4);
  assert.equal(sheet.source!.tool, "music2"); assert.equal(sheet.source!.file, "a.json");
  assert.deepEqual(warnings, []);
  assert.deepEqual(parseCueSheet(JSON.parse(JSON.stringify(sheet))), sheet);
});

test("a numbered name never lands on another section or grows past the id limit", () => {
  const long = "a".repeat(32);
  const { sheet } = exportCueSheet(song({ sections: [{ id: "hook", bars: 1, role: "hook" }, { id: "hook-2", bars: 1, role: "hook" }, { id: long, bars: 1, role: "outro" }],
    arrangement: [{ section: "hook", repeats: 2 }, { section: "hook-2" }, { section: long, repeats: 2 }] }));
  assert.deepEqual(sheet.sections.map((section) => section.id), ["hook", "hook-3", "hook-2", long, `${"a".repeat(30)}-2`]);
});

test("a section without a role exports as groove and says so; other meters are kept", () => {
  const { sheet, warnings } = exportCueSheet(song({ meter: { numerator: 3, denominator: 4 }, sections: [{ id: "x", bars: 2 }], arrangement: [{ section: "x" }] }));
  assert.equal(sheet.sections[0]!.role, "groove"); assert.equal(sheet.meter, 3); assert.equal(sheet.durationS, 3.6);
  assert.deepEqual(warnings, ["SECTION_ROLE_MISSING:x: exported as groove"]);
});

test("a song larger than a sheet is refused", () => {
  assert.throws(() => exportCueSheet(song({ arrangement: [{ section: "hook", repeats: 64 }, { section: "hook" }] })), { code: "E_INPUT" });
  assert.throws(() => exportCueSheet(song({ sections: [{ id: "x", bars: 256 }], arrangement: [{ section: "x", repeats: 5 }] })), { code: "E_INPUT" });
});
