import { resolve } from "node:path";
import { DEFAULT_SCORE_LUFS, scoreSong, withSeconds } from "../../cues/index.ts";
import { isRecipeId } from "../../recipes/index.ts";
import { Music2Error } from "../../shared/index.ts";
import { loadCueSheet, writeJson } from "../cue-files.ts";
import type { CommandSpec } from "../registry.ts";

function inputError(message: string): Music2Error { return new Music2Error("E_INPUT", message, { fix: "run music2 score --help" }); }
function text(values: Record<string, unknown>, name: string): string | undefined {
  const value = values[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) throw inputError(`--${name} requires a value`);
  return value;
}

export const score: CommandSpec = {
  name: "score", summary: "Compose a song that fits a cue sheet",
  usage: "music2 score <cues.json> --genre <id> [--key 'C minor'] [--seed n] [--title text] [--lufs n] [-o song.json] [--force] [--json] (input exits 2; existing output exits 4 without --force)",
  options: {
    genre: { type: "string", description: "Genre recipe id (required)" },
    key: { type: "string", description: "Override key in the card's mode" },
    seed: { type: "string", description: "Uint32 seed (default 1)" },
    title: { type: "string", description: "Song title" },
    lufs: { type: "string", description: `Master loudness target, -30 to -6 (default ${DEFAULT_SCORE_LUFS})` },
    out: { type: "string", short: "o", description: "Write the song JSON to a file" },
    force: { type: "boolean", description: "Replace an existing output file" },
  },
  async run({ args, values, cwd }) {
    if (args.length !== 1) throw inputError("score requires one cue sheet path");
    const genre = text(values, "genre");
    if (genre === undefined) throw inputError("score requires --genre");
    if (!isRecipeId(genre)) throw new Music2Error("E_NOT_FOUND", `unknown recipe: ${genre}`, { fix: "choose an id from music2 recipes" });
    const seed = text(values, "seed");
    if (seed !== undefined && (!/^(?:0|[1-9]\d*)$/.test(seed) || Number(seed) > 0xffffffff)) throw inputError("--seed must be an integer 0..4294967295");
    const lufs = text(values, "lufs");
    if (lufs !== undefined && !/^-?\d+(?:\.\d+)?$/.test(lufs)) throw inputError("--lufs must be a number in -30..-6");
    const key = text(values, "key"); const title = text(values, "title"); const out = text(values, "out");
    if (values["force"] === true && out === undefined) throw inputError("--force requires -o");
    const path = resolve(cwd, args[0]!);
    const sheet = await loadCueSheet(path);
    const { song, warnings } = scoreSong(sheet, { genre, ...(key === undefined ? {} : { key }), ...(title === undefined ? {} : { title }),
      ...(seed === undefined ? {} : { seed: Number(seed) }), ...(lufs === undefined ? {} : { lufs: Number(lufs) }) });
    const summary = { genre, bpm: song.bpm, key: song.key, seed: song.seed, bars: sheet.bars, durationSeconds: withSeconds(sheet).durationS,
      targetLufs: song.master!.targetLufs, sections: song.sections.map(({ id, role, bars }) => ({ id, role, bars })),
      markers: sheet.markers.length, silences: sheet.silences.length };
    if (out === undefined) return { command: "score", data: { song, ...summary }, warnings, text: JSON.stringify(song, null, 2) };
    const written = resolve(cwd, out);
    await writeJson(written, song, [path], values["force"] === true);
    return { command: "score", data: { written, ...summary }, artifacts: [written], warnings, text: [written, ...warnings].join("\n") };
  },
};
