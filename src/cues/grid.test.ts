import assert from "node:assert/strict";
import test from "node:test";
import { Fraction } from "../shared/index.ts";
import { onsets, parseMini } from "../pattern/index.ts";
import { getRecipe, RECIPE_IDS } from "../recipes/index.ts";
import { readBars, restBar, writeBars } from "./grid.tool.ts";

const played = (pattern: string, bars: number): string[] => Array.from({ length: bars }, (_, bar) =>
  onsets(parseMini(pattern), Fraction.of(bar), Fraction.of(bar + 1), { seed: 1, salt: "t" })
    .map((hap) => `${hap.atom.raw}@${hap.whole.begin.sub(Fraction.of(bar)).toString()}`).join(" "));

test("every recipe card reads as sixteenth-note bars and writes back the same notes", () => {
  for (const genre of RECIPE_IDS) for (const track of getRecipe(genre).starterSong.tracks) {
    const bars = readBars(track.pattern!, 16);
    assert.ok(bars.every((bar) => bar.length === 16), `${genre}/${track.id}`);
    if (!track.pattern!.startsWith("<") && track.pattern!.split(" ").length === 14) continue;
    assert.deepEqual(played(writeBars(bars)!, 4), played(track.pattern!, 4), `${genre}/${track.id}`);
  }
});

test("a 14-step hat line continues its figure on the grid", () => {
  assert.equal(writeBars(readBars("hh ~ hh ~ hh ~ hh ~ hh ~ hh ~ hh*2 ~", 16)), "hh ~ hh ~ hh ~ hh ~ hh ~ hh ~ hh*2 ~ hh ~");
});

test("patterns that are not an even grid are refused", () => {
  for (const pattern of ["bd sd", "bd@2 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~"]) assert.throws(() => readBars(pattern, 16), { code: "E_INTERNAL" });
});

test("bars are written as the shortest cycle, and silence as null", () => {
  const a = ["bd", "~"]; const b = ["~", "sd"]; const rest = restBar(2);
  assert.equal(writeBars([rest, rest]), null);
  assert.equal(writeBars([a, a]), "bd ~");
  assert.equal(writeBars([a, b, a, b]), "<[bd ~] [~ sd]>");
  assert.equal(writeBars([a, a, a, rest]), "<[bd ~]!3 ~>");
  assert.equal(writeBars([...Array<string[]>(100).fill(a), rest]), "<[bd ~]!64 [bd ~]!36 ~>");
});

test("a section that would exceed the parser limit joins its rests, then refuses", () => {
  const bars = Array.from({ length: 256 }, (_, i) => restBar(16).map((token, step) => step === i % 15 ? "bd" : i === 255 ? "sd" : token));
  const pattern = writeBars(bars.slice(0, 200))!;
  assert.ok(pattern.length <= 4000);
  assert.deepEqual(played(pattern, 200), bars.slice(0, 200).map((bar) => played(bar.join(" "), 1)[0]));
  const dense = Array.from({ length: 256 }, (_, i) => Array.from({ length: 16 }, (_, step) => (i >> step % 8) % 2 ? "c4" : "eb4"));
  assert.throws(() => writeBars(dense), { code: "E_INPUT" });
});
