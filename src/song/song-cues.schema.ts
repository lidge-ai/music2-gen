/**
 * Optional cue data on Song v1: markers (drop, hit, riser) and rendered silences. Positions are arrangement-absolute and
 * one-based; `beat` sits on a quarter-beat grid. The same position rules apply to a cue sheet (src/cues).
 */
export const MARKER_KINDS = ["drop", "hit", "riser"] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

export interface SongMarker { id: string; kind: MarkerKind; bar: number; beat?: number }
export interface SongSilence { id: string; bar: number; beat?: number; beats: number }
export interface SongCues { markers?: SongMarker[]; silences?: SongSilence[] }
export interface ResolvedCues { markers: Required<SongMarker>[]; silences: Required<SongSilence>[] }

const id = { type: "string", pattern: "^[a-z][a-z0-9_-]{0,31}$" };
const bar = { type: "integer", minimum: 1 };
const beat = { type: "number", minimum: 1, maximum: 12.75, multipleOf: 0.25 };
export const CUES_JSON_SCHEMA = { type: "object", additionalProperties: false, properties: {
  markers: { type: "array", minItems: 0, maxItems: 256, items: { type: "object", required: ["id", "kind", "bar"],
    additionalProperties: false, properties: { id, kind: { enum: [...MARKER_KINDS] }, bar, beat } } },
  silences: { type: "array", minItems: 0, maxItems: 64, items: { type: "object", required: ["id", "bar", "beats"],
    additionalProperties: false,
    properties: { id, bar, beat, beats: { type: "number", minimum: 0.25, maximum: 64, multipleOf: 0.25 } } } },
} };

interface Issue { path: string; message: string }

/** Quarter beats from the start of the arrangement to a one-based bar and beat. */
export function cueBeats(meter: number, position: { bar: number; beat?: number }): number {
  return (position.bar - 1) * meter + (position.beat ?? 1) - 1;
}

/** Rules JSON Schema cannot express: names are unique, positions exist, silences end by the last bar. */
export function cuePositionIssues(cues: SongCues, meter: number, bars: number, path: string): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  const place = (at: string, cue: { id: string; bar: number; beat?: number }): void => {
    const beat = cue.beat ?? 1;
    if (seen.has(cue.id)) issues.push({ path: `${at}.id`, message: `duplicate cue id: ${cue.id}` });
    seen.add(cue.id);
    if (beat >= meter + 1) issues.push({ path: `${at}.beat`, message: `beat ${beat} is outside a ${meter}-beat bar` });
    // A marker may sit on the downbeat right after the last bar (a riser or hit that lands on the end).
    if (cue.bar > bars + 1 || (cue.bar === bars + 1 && beat > 1)) {
      issues.push({ path: `${at}.bar`, message: `bar ${cue.bar} is after the end` });
    }
  };
  cues.markers?.forEach((marker, index) => place(`${path}.markers[${index}]`, marker));
  cues.silences?.forEach((gap, index) => {
    place(`${path}.silences[${index}]`, gap);
    if (cueBeats(meter, gap) + gap.beats > bars * meter) {
      issues.push({ path: `${path}.silences[${index}].beats`, message: "silence runs past the last bar" });
    }
  });
  return issues;
}

export function resolveCues(cues: SongCues): ResolvedCues {
  return {
    markers: (cues.markers ?? []).map(({ id: name, kind, bar: at, beat: offset }) => ({ id: name, kind, bar: at, beat: offset ?? 1 })),
    silences: (cues.silences ?? []).map(({ id: name, bar: at, beat: offset, beats }) => ({ id: name, bar: at, beat: offset ?? 1, beats })),
  };
}
