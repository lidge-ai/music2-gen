import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { main } from "../main.ts";

interface Envelope {
  ok: boolean; command: string; artifacts: string[]; warnings: string[];
  data: { sheet: Record<string, unknown>; song: Record<string, unknown>; report: Report; written: string; commands: { name: string }[] };
  error: { code: string; message: string; fix: string | null; details: { report: Report } };
}
interface Report { ok: boolean; differences: { path: string; planned: unknown; actual: unknown }[];
  audio?: { ok: boolean; silences: { quiet: boolean }[]; accents: { id: string; heard: boolean }[] } }
async function run(cwd: string, ...argv: string[]): Promise<{ exit: number; out: Envelope }> {
  const stdout = new PassThrough(); let text = "";
  stdout.on("data", (chunk) => { text += String(chunk); });
  const exit = await main([...argv, "--json"], { stdout, stderr: new PassThrough(), cwd });
  return { exit, out: JSON.parse(text) as Envelope };
}
const PLAN = { kind: "cue-sheet", version: 1, bpm: 124, bars: 5,
  sections: [{ id: "open", role: "intro", bar: 1, bars: 1 }, { id: "turn", role: "build", bar: 2, bars: 1 },
    { id: "reveal", role: "hook", bar: 3, bars: 2 }, { id: "end", role: "outro", bar: 5, bars: 1 }],
  markers: [{ id: "lift", kind: "riser", bar: 3 }, { id: "drop", kind: "drop", bar: 3 }],
  silences: [{ id: "breath", bar: 2, beat: 4, beats: 1 }] };
async function folder(work: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "music2-cues-"));
  try { await writeFile(join(dir, "plan.json"), JSON.stringify(PLAN)); await work(dir); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test("score, cues, render and the check run as one chain, including forced reruns", () => folder(async (dir) => {
  for (let round = 0; round < 2; round++) {
    const scored = await run(dir, "score", "plan.json", "--genre", "house", "--key", "A minor", "--seed", "1", "--title", "T", "-o", "song.json", "--force");
    assert.equal(scored.exit, 0, JSON.stringify(scored.out)); assert.deepEqual(scored.out.artifacts, [join(dir, "song.json")]);
    const exported = await run(dir, "cues", "song.json", "-o", "cues.json", "--force");
    assert.equal(exported.exit, 0); assert.deepEqual(exported.out.artifacts, [join(dir, "cues.json")]);
    assert.deepEqual(exported.out.data.sheet, JSON.parse(await readFile(join(dir, "cues.json"), "utf8")));
    assert.equal((await run(dir, "render", "song.json", "-o", "score.wav")).exit, 0);
  }
  const bytes = await readFile(join(dir, "song.json"));
  const { data } = (await run(dir, "cues", "song.json")).out;
  assert.equal((data.sheet["source"] as { sha256: string }).sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal((data.sheet["source"] as { file: string }).file, "song.json");
  const checked = await run(dir, "cues", "song.json", "--against", "plan.json", "--wav", "score.wav");
  assert.equal(checked.exit, 0, JSON.stringify(checked.out));
  assert.equal(checked.out.data.report.ok, true); assert.deepEqual(checked.out.data.report.differences, []);
  assert.equal(checked.out.data.report.audio!.accents[0]!.heard, true);
  // The exported sheet is itself a valid input.
  assert.equal((await run(dir, "cues", "song.json", "--against", "cues.json")).out.data.report.audio, undefined);
  assert.deepEqual((await readdir(dir)).sort(), ["cues.json", "plan.json", "score.wav", "song.json"]);

  await writeFile(join(dir, "wrong.json"), JSON.stringify({ ...PLAN, silences: [], markers: [{ id: "drop", kind: "drop", bar: 3, beat: 1.5 }] }));
  const wrong = await run(dir, "cues", "song.json", "--against", "wrong.json", "--wav", "score.wav", "--tolerance-ms", "20");
  assert.equal(wrong.exit, 6); assert.equal(wrong.out.error.code, "E_QA");
  const { report } = wrong.out.error.details;
  assert.equal(report.ok, false);
  assert.deepEqual(report.differences.map((entry) => entry.path), ["markers.drop.beat", "markers.lift", "silences.breath"]);
  assert.match(wrong.out.error.fix!, /markers\.drop\.beat: planned 1\.5, song has 1/);
}));

test("existing outputs need --force, and a sheet cannot be overwritten by its own result", () => folder(async (dir) => {
  await writeFile(join(dir, "song.json"), "keep");
  const refused = await run(dir, "score", "plan.json", "--genre", "house", "-o", "song.json");
  assert.equal(refused.exit, 4); assert.equal(refused.out.error.code, "E_ACCESS"); assert.match(refused.out.error.fix!, /--force/);
  assert.equal(await readFile(join(dir, "song.json"), "utf8"), "keep");
  assert.equal((await run(dir, "score", "plan.json", "--genre", "house", "-o", "plan.json", "--force")).exit, 2);
  assert.deepEqual(JSON.parse(await readFile(join(dir, "plan.json"), "utf8")), PLAN);
  assert.equal((await run(dir, "score", "plan.json", "--genre", "house", "-o", "song.json", "--force")).exit, 0);
  assert.equal((await run(dir, "cues", "song.json", "-o", "plan.json")).exit, 4);
}));

test("without -o both commands print their result; help lists them", () => folder(async (dir) => {
  const scored = await run(dir, "score", "plan.json", "--genre", "techno");
  assert.equal(scored.exit, 0); assert.equal(scored.out.data.song["genre"], "techno"); assert.match(scored.out.warnings[0]!, /^BPM_OUTSIDE_CARD:techno/);
  assert.deepEqual(await readdir(dir), ["plan.json"]);
  for (const lufs of [["--lufs", "-16"], ["--lufs=-16"]]) {
    const quiet = await run(dir, "score", "plan.json", "--genre", "house", ...lufs);
    assert.equal(quiet.out.data.song["master"] && (quiet.out.data.song["master"] as { targetLufs: number }).targetLufs, -16);
  }
  assert.equal((await run(dir, "score", "plan.json", "--genre", "house", "--lufs", "--force")).exit, 2);
  const names = (await run(dir, "help")).out.data.commands.map((command) => command.name);
  assert.ok(names.includes("score") && names.includes("cues"));
}));

test("bad input exits 2 with a precise code", () => folder(async (dir) => {
  await writeFile(join(dir, "broken.json"), "{");
  await writeFile(join(dir, "gap.json"), JSON.stringify({ ...PLAN, bars: 6 }));
  await writeFile(join(dir, "waltz.json"), JSON.stringify({ ...PLAN, meter: 3, silences: [] }));
  await run(dir, "score", "plan.json", "--genre", "house", "-o", "song.json");
  for (const [code, ...argv] of [["E_INPUT", "score"], ["E_INPUT", "score", "plan.json"], ["E_NOT_FOUND", "score", "plan.json", "--genre", "polka"],
    ["E_NOT_FOUND", "score", "none.json", "--genre", "house"], ["E_INPUT", "score", "broken.json", "--genre", "house"],
    ["E_SCHEMA", "score", "gap.json", "--genre", "house"], ["E_INPUT", "score", "waltz.json", "--genre", "house"],
    ["E_INPUT", "score", "plan.json", "--genre", "house", "--seed", "x"], ["E_INPUT", "score", "plan.json", "--genre", "house", "--lufs=-40"],
    ["E_INPUT", "score", "plan.json", "--genre", "house", "--force"], ["E_INPUT", "cues"], ["E_SCHEMA", "cues", "plan.json"],
    ["E_INPUT", "cues", "song.json", "--wav", "a.wav"], ["E_INPUT", "cues", "song.json", "--against", "plan.json", "-o", "x.json"],
    ["E_INPUT", "cues", "song.json", "--against", "plan.json", "--tolerance-ms", "5"],
    ["E_INPUT", "cues", "song.json", "--against", "plan.json", "--wav", "a.wav", "--tolerance-ms", "0"]] as [string, ...string[]][]) {
    const { exit, out } = await run(dir, ...argv);
    assert.equal(exit, 2, argv.join(" ")); assert.equal(out.error.code, code, argv.join(" "));
  }
}));
