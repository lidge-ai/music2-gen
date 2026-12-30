import assert from "node:assert/strict";
import test from "node:test";
import { lintSong, RECIPE_IDS } from "../recipes/index.ts";
import type { RecipeId } from "../recipes/index.ts";
import { renderSong } from "../render/index.ts";
import { validateDawVoiceLanes, validateVoiceParams } from "../render/voices/registry.tool.ts";
import { arrange, buildTimeline, validateSong } from "../song/index.ts";
import type { Song } from "../song/index.ts";
import { compareCueSheets } from "./compare.tool.ts";
import { parseCueSheet, withSeconds } from "./cue-sheet.schema.ts";
import type { CueSheet } from "./cue-sheet.schema.ts";
import { exportCueSheet } from "./export.tool.ts";
import { measureCues } from "./measure.tool.ts";
import { scoreSong } from "./score.tool.ts";

type Form = [id: string, role: string, bars: number][];
function plan(form: Form, extras: Record<string, unknown> = {}): CueSheet {
  let bar = 1;
  const sections = form.map(([id, role, bars]) => { const section = { id, role, bar, bars }; bar += bars; return section; });
  return parseCueSheet({ kind: "cue-sheet", version: 1, bpm: 124, bars: bar - 1, sections, ...extras });
}
const film = (): CueSheet => plan([["open", "intro", 2], ["problem", "verse", 1], ["turn", "build", 3], ["reveal", "hook", 3], ["detail", "breakdown", 1], ["end", "outro", 2]], {
  markers: [{ id: "title", kind: "hit", bar: 2, beat: 2.75 }, { id: "lift", kind: "riser", bar: 7 }, { id: "drop", kind: "drop", bar: 7 }, { id: "logo", kind: "hit", bar: 11 }],
  silences: [{ id: "breath", bar: 6, beat: 4, beats: 1 }] });
const onsetsOf = (song: Song, track: string, from: number, to: number): number[] => {
  const timeline = buildTimeline(validateSong(song));
  return timeline.events.filter((event) => event.track === track).map((event) => event.time * song.bpm / 60).filter((beat) => beat > from - 1e-6 && beat < to - 1e-6);
};
const density = (song: Song, id: string): number => {
  const resolved = validateSong(song); const timeline = buildTimeline(resolved);
  const place = arrange(resolved).find((entry) => entry.section === id)!;
  return new Set(timeline.events.filter((event) => event.bar >= place.startBar && event.bar < place.startBar + place.bars && event.track !== "cues").map((event) => event.track)).size;
};

test("every card gives a valid, lint-clean song that exports the same sheet", () => {
  for (const genre of RECIPE_IDS) {
    const sheet = film();
    const { song } = scoreSong(sheet, { genre });
    const resolved = validateSong(song);
    validateVoiceParams(resolved); validateDawVoiceLanes(resolved);
    assert.equal(lintSong(song).errors, 0, genre);
    const exported = exportCueSheet(resolved).sheet;
    delete exported.source;
    assert.deepEqual(exported, withSeconds(sheet), genre);
    assert.deepEqual(song.sections.map((section) => section.id), sheet.sections.map((section) => section.id));
    assert.equal(song.tailSeconds, 0); assert.equal(song.master!.targetLufs, -14);
  }
});

test("rendered audio meets its own sheet, to the frame, for every card", async () => {
  for (const genre of RECIPE_IDS) {
    const sheet = film();
    const { audio } = await renderSong(validateSong(scoreSong(sheet, { genre }).song), "song.json");
    const report = measureCues(sheet, audio);
    assert.equal(report.ok, true, `${genre}: ${JSON.stringify(report)}`);
    assert.ok(Math.abs(audio.left.length - withSeconds(sheet).durationS! * audio.sampleRate) <= 1.1, genre);
    // The ending decays inside the last bar instead of being cut.
    const last = audio.left.subarray(-Math.round(audio.sampleRate * 0.01));
    assert.ok(last.every((sample) => Math.abs(sample) < 0.003), genre);
  }
});

test("roles map to density: sparse edges, a rising build, a full hook", () => {
  for (const genre of RECIPE_IDS) {
    // The title hit adds one kick to the opening, so leave it out when counting layers.
    const sheet = film();
    const { song } = scoreSong({ ...sheet, markers: sheet.markers.filter((marker) => marker.id !== "title") }, { genre });
    assert.equal(density(song, "reveal"), 5, genre);
    assert.ok(density(song, "open") <= 2, genre);
    assert.equal(density(song, "detail"), 1, genre);
    assert.ok(density(song, "turn") > density(song, "open") && density(song, "turn") < density(song, "reveal"), genre);
    const roll = [12, 16, 20].map((beat) => onsetsOf(song, "roll", beat, beat + 4).length);
    assert.ok(roll[0]! < roll[1]! && roll[1]! < roll[2]!, `${genre} ${roll.join()}`);
    assert.equal(onsetsOf(song, "bass", 12, 24).length, 0, genre);
  }
});

test("a drop gets low end on its beat whatever its section is, and the bar before it is cleared", () => {
  for (const role of ["intro", "verse", "hook", "build", "breakdown", "groove", "outro", "bridge"]) for (const beat of [1, 3.25]) {
    const sheet = plan([["a", "groove", 2], ["b", role, 3], ["c", "verse", 2]], { markers: [{ id: "d", kind: "drop", bar: 3, beat }] });
    const at = 8 + beat - 1;
    for (const genre of ["house", "drill_uk"] as RecipeId[]) {
      const { song } = scoreSong(sheet, { genre });
      for (const track of ["kick", "bass"]) {
        assert.ok(onsetsOf(song, track, at, at + 0.2).length === 1, `${genre} ${role} ${beat} ${track}`);
        assert.equal(onsetsOf(song, track, at - 4, at).length, 0, `${genre} ${role} ${beat} ${track}`);
      }
      assert.ok(onsetsOf(song, "bass", at + 0.1, at + 4).length > 0, `${genre} ${role} ${beat}`);
    }
  }
});

test("one-bar sections, a one-bar song, long sections and slow or fast tempos all score", async () => {
  const short = plan([["a", "intro", 1], ["b", "build", 1], ["c", "hook", 1], ["d", "outro", 1]], { bpm: 97.5,
    markers: [{ id: "r", kind: "riser", bar: 3 }, { id: "d1", kind: "drop", bar: 3 }] });
  const { audio } = await renderSong(validateSong(scoreSong(short, { genre: "trap" }).song), "song.json");
  assert.equal(measureCues(short, audio).ok, true, JSON.stringify(measureCues(short, audio)));
  for (const role of ["hook", "outro", "intro"]) assert.equal(lintSong(scoreSong(plan([["only", role, 1]]), { genre: "house" }).song).errors, 0);
  for (const genre of RECIPE_IDS) for (const role of ["intro", "verse", "hook", "build", "breakdown", "groove", "outro", "bridge"]) {
    const sheet = plan([["long", role, 256], ["end", "outro", 1]], { markers: [{ id: "x", kind: "hit", bar: 100, beat: 2.25 }, { id: "y", kind: "drop", bar: 130 }] });
    assert.deepEqual(compareCueSheets(sheet, exportCueSheet(validateSong(scoreSong(sheet, { genre }).song)).sheet), []);
  }
  for (const bpm of [40, 240]) assert.match(scoreSong(plan([["a", "hook", 2]], { bpm }), { genre: "house" }).warnings[0]!, /^BPM_OUTSIDE_CARD:house/);
  assert.deepEqual(scoreSong(film(), { genre: "house" }).warnings, []);
});

test("the result is deterministic and options change only what they name", () => {
  const first = scoreSong(film(), { genre: "house" }).song;
  assert.deepEqual(scoreSong(film(), { genre: "house" }).song, first);
  const other = scoreSong(film(), { genre: "house", key: "D minor", seed: 9, title: "Cut 2", lufs: -16 }).song;
  assert.deepEqual([other.key, other.seed, other.title, other.master!.targetLufs], ["D minor", 9, "Cut 2", -16]);
  assert.equal(lintSong(other).results.some((result) => result.id === "generic/out_of_key"), false);
  assert.deepEqual(other.cues, first.cues);
});

test("sheets a card cannot serve are refused with the reason", () => {
  const refused = (sheet: CueSheet, message: RegExp, options = {}) =>
    assert.throws(() => scoreSong(sheet, { genre: "house", ...options }), (error: Error & { code?: string }) => error.code === "E_INPUT" && message.test(error.message));
  refused(plan([["a", "hook", 2]], { meter: 3 }), /4\/4; the cue sheet has 3/);
  refused(plan([["a", "hook", 2]], { offset: 1 }), /offset 0/);
  refused(plan([["a", "hook", 1], ["a", "hook", 1]]), /section id a repeats/);
  refused(plan([["a", "hook", 2]], { markers: [{ id: "h", kind: "hit", bar: 1, beat: 2 }], silences: [{ id: "s", bar: 1, beat: 2, beats: 1 }] }), /inside silence s/);
  refused(plan([["a", "hook", 2]]), /lufs/, { lufs: 0 });
  refused(plan([["a", "hook", 2]]), /key mode/, { key: "A major" });
});

test("editing the song changes the exported sheet by exactly that edit", () => {
  const sheet = film();
  const moved = scoreSong(sheet, { genre: "house" }).song;
  moved.cues!.markers!.find((marker) => marker.id === "drop")!.bar = 8;
  assert.deepEqual(compareCueSheets(sheet, exportCueSheet(validateSong(moved)).sheet), [{ path: "markers.drop.bar", planned: 7, actual: 8 }]);
  const longer = scoreSong(sheet, { genre: "house" }).song;
  longer.sections.find((section) => section.id === "reveal")!.bars++;
  const exported = exportCueSheet(validateSong(longer)).sheet;
  assert.equal(exported.sections.at(-1)!.bar, 12);
  assert.deepEqual(compareCueSheets(sheet, exported), [{ path: "bars", planned: 12, actual: 13 }, { path: "sections.reveal.bars", planned: 3, actual: 4 }]);
});

test("a hit is heard on every sixteenth of the bar under a full groove", async () => {
  const markers = Array.from({ length: 16 }, (_, i) => ({ id: `h${i}`, kind: "hit", bar: i + 2, beat: 1 + i / 4 }));
  for (const [genre, bpm] of [["house", 124], ["drill_uk", 138], ["trap", 170], ["lofi_hiphop", 75]] as const) {
    const sheet = plan([["a", "hook", 18]], { bpm, markers });
    const { audio } = await renderSong(validateSong(scoreSong(sheet, { genre }).song), "song.json");
    assert.deepEqual(measureCues(sheet, audio).accents.filter((accent) => !accent.heard), [], genre);
  }
});

test("a hit after the last chord keeps its kick and still fades before the end", async () => {
  const sheet = plan([["a", "verse", 6]], { bpm: 109, markers: [{ id: "x", kind: "hit", bar: 6, beat: 3.75 }, { id: "z", kind: "hit", bar: 6, beat: 4.75 }] });
  const { song } = scoreSong(sheet, { genre: "house" });
  assert.equal(onsetsOf(song, "kick", 22.75, 23).length, 1);
  assert.equal(onsetsOf(song, "kick", 23.75, 24).length, 0);
  const { audio } = await renderSong(validateSong(song), "song.json");
  assert.ok(audio.left.subarray(-100).every((sample) => Math.abs(sample) < 0.01));
  assert.equal(measureCues(sheet, audio).ok, true, JSON.stringify(measureCues(sheet, audio)));
});
