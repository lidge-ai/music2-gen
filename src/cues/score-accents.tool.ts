/** The `cues` track: transition sounds at absolute beats, so a riser can cross sections and end exactly on its marker. */
import { cueBeats } from "../song/index.ts";
import type { NoteInput, Track } from "../song/index.ts";
import type { CueSheet } from "./cue-sheet.schema.ts";

export const CUES_TRACK = "cues";
const RISER_BEATS = 8;
const LONG_RISER_BEATS = 16;
const RING_MAX_S = 1.5;
const RING_MIN_S = 0.2;

export interface AccentOptions { sheet: CueSheet; rootMidi: number; resolveBeat: number; gain: number }

/** Riser length: two bars by default, four when a build of that length leads in, never past an earlier drop or riser end. */
function riserLength(sheet: CueSheet, at: number): number {
  const earlier = sheet.markers.filter((marker) => marker.kind !== "hit").map((marker) => cueBeats(sheet.meter, marker)).filter((beat) => beat < at);
  const room = at - Math.max(0, ...earlier);
  const build = sheet.sections.find((section) => section.role === "build" &&
    (section.bar - 1) * sheet.meter <= at - LONG_RISER_BEATS && (section.bar - 1 + section.bars) * sheet.meter >= at);
  return Math.min(room, build ? LONG_RISER_BEATS : RISER_BEATS);
}

export function accentTrack({ sheet, rootMidi, resolveBeat, gain }: AccentOptions): { track: Track; warnings: string[] } {
  const warnings: string[] = [];
  const notes: NoteInput[] = [];
  const total = sheet.bars * sheet.meter;
  const strikes = [resolveBeat];
  for (const marker of sheet.markers) {
    const at = cueBeats(sheet.meter, marker);
    if (marker.kind === "riser") {
      const length = riserLength(sheet, at);
      if (length <= 0) { warnings.push(`RISER_NO_ROOM:${marker.id}: nothing plays before its position`); continue; }
      notes.push({ start: at - length, length, sample: "riser", velocity: 0.5 },
        { start: at - length, length, sample: "pitchriser", velocity: 0.35 });
    } else if (at >= total) warnings.push(`MARKER_AT_END:${marker.id}: the song ends here, so no sound can start`);
    else {
      strikes.push(at);
      if (marker.kind === "drop") notes.push({ start: at, length: 1, sample: "impact", velocity: 0.9 },
        { start: at, length: 1, sample: "subdrop", velocity: 0.5 });
      else notes.push({ start: at, length: 1, sample: "impact:1", velocity: 0.8 });
    }
  }
  const accented = strikes.slice(1).includes(resolveBeat);
  if (!accented) notes.push({ start: resolveBeat, length: 1, sample: "impact:2", velocity: 0.6 });
  // One decay serves the whole track and fits the ending. Later strikes keep it and are faded out instead.
  const last = Math.max(...strikes);
  const room = (total - resolveBeat) * 60 / sheet.bpm;
  const impactDecay = Math.round(Math.max(RING_MIN_S, Math.min(RING_MAX_S, room * 0.9)) * 1000) / 1000;
  const pitchHz = Math.round(440 * 2 ** ((rootMidi - 69) / 12) * 100) / 100;
  const automation = last > resolveBeat ? { automation: [{ target: "gain", points: [{ at: 0, value: gain },
    { at: last + (total - last) / 4, value: gain }, { at: total, value: -60 }] }] } : {};
  return { warnings, track: { id: CUES_TRACK, kind: "drums", instrument: "sfx", gain, ...automation,
    params: { impactDecay, pitchHz, riserSemitones: 12 }, notes: notes.sort((a, b) => a.start - b.start) } };
}
