import { basename, resolve } from "node:path";
import { readWav } from "../../audio-io/index.ts";
import { compareCueSheets, DEFAULT_TOLERANCE_MS, exportCueSheet, measureCues } from "../../cues/index.ts";
import type { CueDifference, CueMeasurement } from "../../cues/index.ts";
import { Music2Error } from "../../shared/index.ts";
import { validateSong } from "../../song/index.ts";
import { loadCueSheet, readJson, writeJson } from "../cue-files.ts";
import type { CommandSpec } from "../registry.ts";

function inputError(message: string): Music2Error { return new Music2Error("E_INPUT", message, { fix: "run music2 cues --help" }); }
function text(values: Record<string, unknown>, name: string): string | undefined {
  const value = values[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) throw inputError(`--${name} requires a value`);
  return value;
}

/** One line per failed check, for human output and the error's fix text. */
function mismatchLines(differences: CueDifference[], audio: CueMeasurement | null): string[] {
  const lines = differences.map(({ path, planned, actual }) => `${path}: planned ${planned ?? "none"}, song has ${actual ?? "none"}`);
  if (!audio) return lines;
  if (!audio.longEnough) lines.push(`wav: ${audio.durationS} s is shorter than ${audio.plannedDurationS} s`);
  for (const gap of audio.silences) if (!gap.quiet) lines.push(`silence ${gap.id}: ${gap.dbfs ?? "no audio"} dBFS, needs ${audio.limits.silenceMaxDbfs} or lower`);
  for (const accent of audio.accents) {
    if (!accent.heard) lines.push(`${accent.kind} ${accent.id}: nearest onset ${accent.offsetMs === null ? "not found" : `${accent.offsetMs} ms away`}, tolerance ${audio.toleranceMs} ms`);
    if (accent.lifted === false) lines.push(`drop ${accent.id}: level ${accent.liftDb ?? "?"} dB and brightness ${accent.brightnessLiftDb ?? "?"} dB, needs +${audio.limits.liftDb} or +${audio.limits.brightnessLiftDb}`);
  }
  return lines;
}

export const cues: CommandSpec = {
  name: "cues", summary: "Export a song's cue sheet or check a song and WAV against one",
  usage: "music2 cues <song.json> [-o cues.json] [--force] | <song.json> --against <cues.json> [--wav score.wav] [--tolerance-ms 30] [--json] (mismatch exits 6)",
  options: {
    out: { type: "string", short: "o", description: "Write the exported cue sheet to a file" },
    force: { type: "boolean", description: "Replace an existing output file" },
    against: { type: "string", description: "Compare the song with this cue sheet" },
    wav: { type: "string", description: "Also measure this full-song WAV against the sheet" },
    "tolerance-ms": { type: "string", description: `Onset tolerance in ms, 1 to 200 (default ${DEFAULT_TOLERANCE_MS})` },
  },
  async run({ args, values, cwd }) {
    if (args.length !== 1) throw inputError("cues requires one song path");
    const out = text(values, "out"); const against = text(values, "against");
    const wav = text(values, "wav"); const tolerance = text(values, "tolerance-ms");
    if (against === undefined && (wav !== undefined || tolerance !== undefined)) throw inputError("--wav and --tolerance-ms require --against");
    if (tolerance !== undefined && wav === undefined) throw inputError("--tolerance-ms requires --wav");
    if (against !== undefined && out !== undefined) throw inputError("-o exports a sheet and cannot be combined with --against");
    if (values["force"] === true && out === undefined) throw inputError("--force requires -o");
    const toleranceMs = tolerance === undefined ? DEFAULT_TOLERANCE_MS : Number(tolerance);
    if (!Number.isFinite(toleranceMs) || toleranceMs < 1 || toleranceMs > 200) throw inputError("--tolerance-ms must be 1..200");
    const songPath = resolve(cwd, args[0]!);
    const { value, sha256 } = await readJson(songPath, "song");
    const { sheet, warnings } = exportCueSheet(validateSong(value), { file: basename(songPath), sha256 });
    if (against === undefined) {
      if (out === undefined) return { command: "cues", data: { sheet }, warnings, text: JSON.stringify(sheet, null, 2) };
      const written = resolve(cwd, out);
      await writeJson(written, sheet, [songPath], values["force"] === true);
      return { command: "cues", data: { written, sheet }, artifacts: [written], warnings, text: [written, ...warnings].join("\n") };
    }
    const planned = await loadCueSheet(resolve(cwd, against));
    const differences = compareCueSheets(planned, sheet);
    const audio = wav === undefined ? null : measureCues(planned, await readWav(resolve(cwd, wav)), toleranceMs);
    const report = { ok: differences.length === 0 && (audio?.ok ?? true), differences, ...(audio ? { audio } : {}) };
    if (!report.ok) {
      const lines = mismatchLines(differences, audio);
      throw new Music2Error("E_QA", `song does not match the cue sheet: ${lines.length} mismatch(es)`, { details: { report }, fix: lines.join("\n") });
    }
    return { command: "cues", data: { report }, warnings, text: audio ? "Song and WAV match the cue sheet." : "Song matches the cue sheet." };
  },
};
