/**
 * Cue sheet v1: the timing file a picture editor and music2 exchange. Bars and beats are one-based and authoritative; the
 * `*S` fields are derived seconds. schema/cue-sheet.v1.json is the published contract, and a test keeps this copy equal to it.
 */
import { checkFields } from "../render/fx/fx-validate.tool.ts";
import { Music2Error } from "../shared/index.ts";
import { cueBeats, cuePositionIssues } from "../song/index.ts";
import type { MarkerKind, Section } from "../song/index.ts";

export interface CueSection { id: string; role: NonNullable<Section["role"]>; bar: number; bars: number; startS?: number; endS?: number }
export interface CueMarker { id: string; kind: MarkerKind; bar: number; beat: number; atS?: number }
export interface CueSilence { id: string; bar: number; beat: number; beats: number; startS?: number; endS?: number }
export interface CueSource { tool: "vid2" | "music2"; version: string; file?: string; sha256?: string }
export interface CueSheet {
  $schema?: string; kind: "cue-sheet"; version: 1; bpm: number; meter: number; offset: number; bars: number;
  durationS?: number; sections: CueSection[]; markers: CueMarker[]; silences: CueSilence[]; source?: CueSource;
}

export const MAX_SHEET_BARS = 1024;
export const MAX_SHEET_SECTIONS = 64;

const id = { type: "string", pattern: "^[a-z][a-z0-9_-]{0,31}$" };
const bar = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const beat = { default: 1, type: "number", minimum: 1, maximum: 12.75, multipleOf: 0.25 };
const seconds = { type: "number", minimum: 0 };
export const CUE_SHEET_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema", type: "object",
  properties: {
    $schema: { type: "string" }, kind: { type: "string", const: "cue-sheet" }, version: { type: "number", const: 1 },
    bpm: { type: "number", minimum: 40, maximum: 240 }, meter: { default: 4, type: "integer", minimum: 2, maximum: 12 },
    offset: { default: 0, type: "number", minimum: 0 }, bars: { type: "integer", minimum: 1, maximum: MAX_SHEET_BARS },
    durationS: { type: "number", exclusiveMinimum: 0 },
    sections: { minItems: 1, maxItems: MAX_SHEET_SECTIONS, type: "array", items: { type: "object", properties: {
      id, role: { type: "string", enum: ["intro", "verse", "hook", "build", "breakdown", "groove", "outro", "bridge"] }, bar,
      bars: { type: "integer", minimum: 1, maximum: 256 }, startS: seconds, endS: seconds,
    }, required: ["id", "role", "bar", "bars"], additionalProperties: false } },
    markers: { default: [], maxItems: 256, type: "array", items: { type: "object", properties: {
      id, kind: { type: "string", enum: ["drop", "hit", "riser"] }, bar, beat, atS: seconds,
    }, required: ["id", "kind", "bar"], additionalProperties: false } },
    silences: { default: [], maxItems: 64, type: "array", items: { type: "object", properties: {
      id, bar, beat, beats: { type: "number", minimum: 0.25, maximum: 64, multipleOf: 0.25 }, startS: seconds, endS: seconds,
    }, required: ["id", "bar", "beats"], additionalProperties: false } },
    source: { type: "object", properties: {
      tool: { type: "string", enum: ["vid2", "music2"] }, version: { type: "string", minLength: 1 }, file: { type: "string" },
      sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
    }, required: ["tool", "version"], additionalProperties: false },
  },
  required: ["kind", "version", "bpm", "bars", "sections"], additionalProperties: false,
} as const;

interface Issue { path: string; message: string }

/** Relational rules: sections tile 1..bars, cue positions exist, cue names are unique. */
export function cueSheetIssues(sheet: CueSheet): Issue[] {
  const issues: Issue[] = [];
  let next = 1;
  sheet.sections.forEach((section, index) => {
    if (section.bar !== next) issues.push({ path: `$.sections[${index}].bar`,
      message: `expected bar ${next}: sections must follow each other without gaps` });
    next = section.bar + section.bars;
  });
  if (next !== sheet.bars + 1) issues.push({ path: "$.bars", message: `sections end at bar ${next - 1}, the sheet has ${sheet.bars}` });
  return [...issues, ...cuePositionIssues(sheet, sheet.meter, sheet.bars, "$")];
}

/** Validate a decoded cue sheet and fill its defaults. Derived seconds are read but never trusted. */
export function parseCueSheet(value: unknown, label = "cue sheet"): CueSheet {
  const issues: Issue[] = [];
  checkFields(value, CUE_SHEET_JSON_SCHEMA, "$", issues);
  if (issues.length === 0) {
    const input = value as Omit<CueSheet, "markers" | "silences"> & {
      markers?: (Omit<CueMarker, "beat"> & { beat?: number })[]; silences?: (Omit<CueSilence, "beat"> & { beat?: number })[] };
    const sheet: CueSheet = { ...input, meter: input.meter ?? 4, offset: input.offset ?? 0,
      sections: input.sections.map((section) => ({ ...section })),
      markers: (input.markers ?? []).map((marker) => ({ ...marker, beat: marker.beat ?? 1 })),
      silences: (input.silences ?? []).map((gap) => ({ ...gap, beat: gap.beat ?? 1 })) };
    issues.push(...cueSheetIssues(sheet));
    if (issues.length === 0) return sheet;
  }
  throw new Music2Error("E_SCHEMA", `invalid cue sheet: ${label}`, { details: { issues }, fix: "correct the listed cue sheet fields" });
}

type Grid = Pick<CueSheet, "bpm" | "meter" | "offset">;

/** Seconds of a quarter-beat offset from the first bar. */
export function secondsAtBeat(sheet: Grid, beats: number): number { return sheet.offset + beats * 60 / sheet.bpm; }

/** Seconds of a one-based bar and beat. */
export function cueSeconds(sheet: Grid, at: number, offset = 1): number {
  return secondsAtBeat(sheet, cueBeats(sheet.meter, { bar: at, beat: offset }));
}

/** Fill the derived second fields from the bar grid, rounded to a microsecond so sheets compare and hash stably. */
export function withSeconds(sheet: CueSheet): CueSheet {
  const at = (beats: number): number => Math.round(secondsAtBeat(sheet, beats) * 1e6) / 1e6;
  return { ...sheet, durationS: at(sheet.bars * sheet.meter),
    sections: sheet.sections.map((section) => ({ ...section, startS: at((section.bar - 1) * sheet.meter),
      endS: at((section.bar - 1 + section.bars) * sheet.meter) })),
    markers: sheet.markers.map((marker) => ({ ...marker, atS: at(cueBeats(sheet.meter, marker)) })),
    silences: sheet.silences.map((gap) => ({ ...gap, startS: at(cueBeats(sheet.meter, gap)),
      endS: at(cueBeats(sheet.meter, gap) + gap.beats) })) };
}

/** Beats compared on each side of a drop. Null when a neighbouring drop or the song edge leaves no room. */
export interface DropWindows { at: number; before: { from: number; to: number } | null; after: { from: number; to: number } | null }

const quarter = (beats: number): number => Math.floor(beats * 4) / 4;

/** Up to one bar of music each side of a drop, skipping any silence that leads into it. */
export function dropWindows(sheet: Pick<CueSheet, "meter" | "bars" | "markers" | "silences">, drop: { bar: number; beat: number }): DropWindows {
  const at = cueBeats(sheet.meter, drop);
  const drops = sheet.markers.filter((marker) => marker.kind === "drop").map((marker) => cueBeats(sheet.meter, marker));
  const gaps = sheet.silences.map((gap) => ({ from: cueBeats(sheet.meter, gap), to: cueBeats(sheet.meter, gap) + gap.beats }));
  let lead = at;
  for (let gap = gaps.find((g) => g.from < lead && g.to >= lead); gap; gap = gaps.find((g) => g.from < lead && g.to >= lead)) lead = gap.from;
  const previous = Math.max(...drops.filter((other) => other < at), -Infinity);
  const before = quarter(Math.min(sheet.meter, lead, previous === -Infinity ? Infinity : (lead - previous) / 2));
  const limit = Math.min(sheet.bars * sheet.meter, ...gaps.filter((gap) => gap.from >= at).map((gap) => gap.from),
    ...drops.filter((other) => other > at).map((other) => at + (other - at) / 2));
  const after = quarter(Math.min(sheet.meter, limit - at));
  return { at, before: before > 0 ? { from: lead - before, to: lead } : null, after: after > 0 ? { from: at, to: at + after } : null };
}
