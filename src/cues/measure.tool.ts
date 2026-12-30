import { measureBands } from "../analyze/index.ts";
import type { StereoBuffer } from "../audio-io/index.ts";
import { createSvfState, designSvf, processSvfSample } from "../render/fx/svf.tool.ts";
import type { SvfMode } from "../render/fx/svf.tool.ts";
import { detectOnsets } from "../sampler/index.ts";
import { cueBeats } from "../song/index.ts";
import { dropWindows, secondsAtBeat } from "./cue-sheet.schema.ts";
import type { CueMarker, CueSheet } from "./cue-sheet.schema.ts";

/** Loudest RMS that still counts as a silence. */
export const SILENCE_MAX_DBFS = -50;
/** Skipped at each edge of a silence: the 5 ms ramps lie inside the window, and encoders smear a little further. */
export const SILENCE_GUARD_MS = 10;
/** A drop passes when the bar after it is this much louder, or carries this much more of its energy above 2 kHz. */
export const LEVEL_LIFT_DB = 1;
export const BRIGHTNESS_LIFT_DB = 3;
export const DEFAULT_TOLERANCE_MS = 30;
const ONSET_CONTEXT_S = 0.6;
/** Splits that keep a low hit visible under a noise riser and a bright hit visible over a sustained bass. */
const LOW_SPLIT_HZ = 200;
const HIGH_SPLIT_HZ = 2000;
const FLOOR_DB = -120;

export interface SilenceCheck { id: string; startS: number; endS: number; dbfs: number | null; quiet: boolean }
export interface AccentCheck {
  id: string; kind: "drop" | "hit"; atS: number; nearestS: number | null; offsetMs: number | null; heard: boolean;
  /** Drops only, and only when there is music on both sides to compare. */
  liftDb?: number; brightnessLiftDb?: number; lifted?: boolean;
}
export interface CueMeasurement {
  ok: boolean; durationS: number; plannedDurationS: number; longEnough: boolean; toleranceMs: number;
  limits: { silenceMaxDbfs: number; liftDb: number; brightnessLiftDb: number };
  silences: SilenceCheck[]; accents: AccentCheck[];
  /** Checks that the sheet itself rules out; they do not fail the report. */
  skipped: { id: string; reason: string }[];
}

const round = (value: number, places = 2): number => Math.round(value * 10 ** places) / 10 ** places;

function slice(audio: StereoBuffer, from: number, to: number): StereoBuffer {
  return { ...audio, left: audio.left.subarray(from, to), right: audio.right.subarray(from, to) };
}

/** RMS over both channels in dBFS, floored so an all-zero window stays a number. */
function rmsDb(audio: StereoBuffer): number {
  let sum = 0;
  for (let i = 0; i < audio.left.length; i++) sum += audio.left[i]! ** 2 + audio.right[i]! ** 2;
  return Math.max(FLOOR_DB, 10 * Math.log10(sum / (2 * audio.left.length) || 1e-30));
}

function highShareDb(audio: StereoBuffer): number {
  const share = measureBands(audio).bands.filter((band) => band.name === "presence" || band.name === "air")
    .reduce((sum, band) => sum + band.share, 0);
  return Math.max(FLOOR_DB, 10 * Math.log10(share || 1e-30));
}

function filtered(audio: StereoBuffer, mode: SvfMode, hz: number): StereoBuffer {
  const design = designSvf(hz, Math.SQRT1_2, audio.sampleRate);
  const run = (channel: Float32Array): Float32Array => {
    const state = createSvfState();
    return channel.map((sample) => processSvfSample(sample, design, state, mode));
  };
  return { ...audio, left: run(audio.left), right: run(audio.right) };
}

/** Closest detected onset to a position. The excerpt is padded so an onset on the first sample is still a rise. */
function nearestOnset(audio: StereoBuffer, seconds: number): number | null {
  const rate = audio.sampleRate;
  const from = Math.round((seconds - ONSET_CONTEXT_S) * rate);
  const length = Math.round(2 * ONSET_CONTEXT_S * rate);
  const first = Math.max(0, from);
  const last = Math.min(audio.left.length, from + length);
  if (first >= last) return null;
  const left = new Float32Array(length); const right = new Float32Array(length);
  left.set(audio.left.subarray(first, last), first - from); right.set(audio.right.subarray(first, last), first - from);
  const excerpt = { ...audio, left, right };
  const times = [excerpt, filtered(excerpt, "lowpass", LOW_SPLIT_HZ), filtered(excerpt, "highpass", HIGH_SPLIT_HZ)]
    .flatMap((band) => detectOnsets(band, { sensitivity: 0.9, minGapMs: 30 })).map((frame) => (from + frame) / rate);
  return times.reduce<number | null>((best, time) =>
    best === null || Math.abs(time - seconds) < Math.abs(best - seconds) ? time : best, null);
}

/**
 * Check a rendered file against a sheet. Onsets prove that something starts at each hit and drop, not that a listener would
 * call it the accent; the lift compares up to one bar of music each side of a drop and ignores a silence leading into it.
 */
export function measureCues(sheet: CueSheet, audio: StereoBuffer, toleranceMs = DEFAULT_TOLERANCE_MS): CueMeasurement {
  const rate = audio.sampleRate;
  const frames = audio.left.length;
  const durationS = frames / rate;
  const plannedDurationS = secondsAtBeat(sheet, sheet.bars * sheet.meter);
  const window = (from: number, to: number, guard = 0): StereoBuffer | null => {
    const start = Math.max(0, Math.round((secondsAtBeat(sheet, from) + guard) * rate));
    const end = Math.min(frames, Math.round((secondsAtBeat(sheet, to) - guard) * rate));
    return end > start ? slice(audio, start, end) : null;
  };
  const silences = sheet.silences.map((gap): SilenceCheck => {
    const from = cueBeats(sheet.meter, gap);
    const part = window(from, from + gap.beats, SILENCE_GUARD_MS / 1000);
    const dbfs = part ? round(rmsDb(part)) : null;
    return { id: gap.id, startS: round(secondsAtBeat(sheet, from), 6), endS: round(secondsAtBeat(sheet, from + gap.beats), 6),
      dbfs, quiet: dbfs !== null && dbfs <= SILENCE_MAX_DBFS };
  });
  const skipped: CueMeasurement["skipped"] = [];
  const lift = (marker: CueMarker): Pick<AccentCheck, "liftDb" | "brightnessLiftDb" | "lifted"> => {
    const { before, after } = dropWindows(sheet, marker);
    if (!before || !after) {
      skipped.push({ id: marker.id, reason: "no music on both sides of the drop to compare" });
      return {};
    }
    const quiet = window(before.from, before.to);
    const loud = window(after.from, after.to);
    if (!quiet || !loud) return { lifted: false };
    const liftDb = round(rmsDb(loud) - rmsDb(quiet));
    const brightnessLiftDb = round(highShareDb(loud) - highShareDb(quiet));
    return { liftDb, brightnessLiftDb,
      lifted: rmsDb(loud) > SILENCE_MAX_DBFS && (liftDb >= LEVEL_LIFT_DB || brightnessLiftDb >= BRIGHTNESS_LIFT_DB) };
  };
  const accents: AccentCheck[] = [];
  for (const marker of sheet.markers) {
    if (marker.kind === "riser") continue;
    const at = cueBeats(sheet.meter, marker);
    if (at >= sheet.bars * sheet.meter) {
      skipped.push({ id: marker.id, reason: "the music ends at this position" });
      continue;
    }
    const atS = secondsAtBeat(sheet, at);
    const nearestS = nearestOnset(audio, atS);
    const offset = nearestS === null ? null : (nearestS - atS) * 1000;
    accents.push({ id: marker.id, kind: marker.kind, atS: round(atS, 6), nearestS: nearestS === null ? null : round(nearestS, 6),
      offsetMs: offset === null ? null : round(offset), heard: offset !== null && Math.abs(offset) <= toleranceMs,
      ...(marker.kind === "drop" ? lift(marker) : {}) });
  }
  // A longer file may hold an effects tail; a shorter one is missing music. One frame covers rounding.
  const longEnough = durationS + 1.5 / rate >= plannedDurationS;
  return { ok: longEnough && silences.every((gap) => gap.quiet) && accents.every((accent) => accent.heard && accent.lifted !== false),
    durationS: round(durationS, 6), plannedDurationS: round(plannedDurationS, 6), longEnough, toleranceMs,
    limits: { silenceMaxDbfs: SILENCE_MAX_DBFS, liftDb: LEVEL_LIFT_DB, brightnessLiftDb: BRIGHTNESS_LIFT_DB },
    silences, accents, skipped };
}
