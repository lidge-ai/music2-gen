import { buildSongArrangement } from "../recipes/new.tool.ts";
import { getRecipe, newSong } from "../recipes/index.ts";
import type { RecipeId } from "../recipes/index.ts";
import { noteToMidi } from "../pattern/index.ts";
import { Music2Error } from "../shared/index.ts";
import { cueBeats, validateSong } from "../song/index.ts";
import type { Section, Song, Track } from "../song/index.ts";
import { dropWindows } from "./cue-sheet.schema.ts";
import type { CueSection, CueSheet } from "./cue-sheet.schema.ts";
import { readBars, REST, restBar, STEPS_PER_BEAT, writeBars } from "./grid.tool.ts";
import type { Bar } from "./grid.tool.ts";
import { accentTrack, CUES_TRACK } from "./score-accents.tool.ts";

export interface ScoreOptions { genre: RecipeId; key?: string; seed?: number; title?: string; lufs?: number }
export interface ScoreResult { song: Song; warnings: string[] }
export const DEFAULT_SCORE_LUFS = -14;
export const ROLL_TRACK = "roll";
const PHRASE_BARS = 8;
/** Beats of kick and bass that follow every drop, whatever the section's role is. */
const DROP_BEATS = 4;
/** Seconds a kick needs to die away. */
const KICK_ROOM_S = 0.3;

function input(message: string, fix?: string): never { throw new Music2Error("E_INPUT", message, fix === undefined ? {} : { fix }); }

function checkSheet(sheet: CueSheet, options: ScoreOptions): string[] {
  const card = getRecipe(options.genre);
  if (sheet.meter !== card.meter.numerator) {
    input(`${card.id} is written in ${card.meter.numerator}/${card.meter.denominator}; the cue sheet has ${sheet.meter} beats per bar`,
      `use a ${card.meter.numerator}-beat cue sheet, or compose this meter by hand`);
  }
  if (sheet.offset !== 0) input("a song starts at 0 s, so score needs a cue sheet with offset 0", "place the audio later in the picture edit instead");
  const ids = new Set<string>();
  for (const { id } of sheet.sections) {
    if (ids.has(id)) input(`section id ${id} repeats; every section of a scored song needs its own id`, "rename the repeated section");
    ids.add(id);
  }
  for (const marker of sheet.markers.filter((entry) => entry.kind !== "riser")) {
    const at = cueBeats(sheet.meter, marker);
    const gap = sheet.silences.find((entry) => at >= cueBeats(sheet.meter, entry) && at < cueBeats(sheet.meter, entry) + entry.beats);
    if (gap) input(`${marker.kind} ${marker.id} falls inside silence ${gap.id}, so it cannot sound`, "end the silence on the marker or move one of them");
  }
  return sheet.bpm < card.bpm.min || sheet.bpm > card.bpm.max ?
    [`BPM_OUTSIDE_CARD:${card.id}: ${sheet.bpm} is outside ${card.bpm.min}..${card.bpm.max}`] : [];
}

const firstToken = (bars: readonly Bar[]): string => {
  const token = bars.flat().find((entry) => entry !== REST);
  if (!token) throw new Music2Error("E_INTERNAL", "recipe track has no notes");
  return token.replace(/[*?(].*$/, "");
};

/** Which card layers sound at a step. The card's own section mutes apply first; roles then thin or fill them. */
function keepsStep(role: CueSection["role"], track: string, bar: number, step: number, bars: number, steps: number): boolean | null {
  // Alternate single bars in short sections and four-bar blocks in long ones, so patterns stay readable.
  const answered = Math.floor(bar / (bars > 32 ? 4 : 1)) % 2 === 0;
  switch (role) {
    case "intro": return track === "melody" ? answered : track === "hats" ? null : false;
    case "outro": return track === "melody" ? answered : track === "kick" ? step === 0 :
      track === "hats" ? (bar * steps + step) / (bars * steps) < 0.5 : false;
    case "breakdown": return track === "melody";
    case "build": return track === "melody" || track === "hats" ? true : track === "snare" ? false : null;
    case "hook": case "groove": return true;
    default: return null;
  }
}

/** Snare roll that doubles its rate at half and three quarters of a build. */
function rollsStep(progress: number, step: number): boolean {
  return step % (progress < 0.5 ? STEPS_PER_BEAT : progress < 0.75 ? 2 : 1) === 0;
}

interface Grid { sheet: CueSheet; steps: number; base: Map<string, Bar[]>; lines: Map<string, Bar[]> }

function layRoles(song: Song, grid: Grid): void {
  const { sheet, steps, base, lines } = grid;
  for (const section of sheet.sections) {
    const card = buildSongArrangement(structuredClone(song), [{ role: section.role, bars: section.bars }]).sections[0]!;
    for (const [track, cycle] of base) {
      const own = card.patterns?.[track];
      const source = typeof own === "string" ? readBars(own, steps) : cycle;
      for (let bar = 0; bar < section.bars; bar++) {
        const phraseEnd = section.bars > PHRASE_BARS && (bar + 1) % PHRASE_BARS === 0 && bar + 1 < section.bars && section.role !== "intro";
        lines.get(track)!.push(source[bar % source.length]!.map((token, step) => {
          const keep = keepsStep(section.role, track, bar, step, section.bars, steps) ?? own !== null;
          return keep && !(phraseEnd && track === "kick" && step >= steps - STEPS_PER_BEAT) ? token : REST;
        }));
      }
    }
    const roll = firstToken(base.get("snare")!);
    for (let bar = 0; bar < section.bars; bar++) lines.get(ROLL_TRACK)!.push(restBar(steps).map((_, step) =>
      section.role === "build" && rollsStep((bar * steps + step) / (section.bars * steps), step) ? roll : REST));
  }
}

/** Pull the drums and bass out of the bar before each drop, then guarantee low end from the drop on. */
function shapeDrops({ sheet, steps, base, lines }: Grid): void {
  const total = sheet.bars * steps;
  const drops = sheet.markers.filter((marker) => marker.kind === "drop").map((marker) => dropWindows(sheet, marker))
    .filter((drop) => drop.at < sheet.bars * sheet.meter).sort((a, b) => a.at - b.at);
  const set = (track: string, at: number, token: string): void => { lines.get(track)![Math.floor(at / steps)]![at % steps] = token; };
  const get = (track: string, at: number): string => lines.get(track)![Math.floor(at / steps)]![at % steps]!;
  drops.forEach((drop, index) => {
    const at = drop.at * STEPS_PER_BEAT;
    if (drop.before) for (let step = drop.before.from * STEPS_PER_BEAT; step < at; step++) {
      for (const track of ["kick", "bass", "snare", "hats"]) set(track, step, REST);
    }
    const bar = Math.floor(drop.at / sheet.meter) + 1;
    const section = sheet.sections.find((entry) => bar >= entry.bar && bar < entry.bar + entry.bars)!;
    const next = drops[index + 1];
    const limit = Math.min(total, next ? (next.before?.from ?? next.at) * STEPS_PER_BEAT : total);
    const end = Math.min(limit, Math.max(at + DROP_BEATS * STEPS_PER_BEAT, (section.bar - 1 + section.bars) * steps));
    for (let step = at; step < end; step++) {
      set(ROLL_TRACK, step, REST);
      for (const track of ["kick", "bass"]) if (get(track, step) === REST) {
        const cycle = base.get(track)!;
        set(track, step, cycle[Math.floor(step / steps) % cycle.length]![step % steps]!);
      }
    }
    for (const track of ["kick", "bass"]) if (get(track, at) === REST) set(track, at, firstToken(base.get(track)!));
  });
}

/** The kick joins each hit and the sixteenth before it is cleared, so the accent stands out under dense patterns too. A hit too close to the end would cut it off. */
function strikeHits({ sheet, steps, base, lines }: Grid): void {
  const last = sheet.bars * steps - KICK_ROOM_S * sheet.bpm / 60 * STEPS_PER_BEAT;
  for (const marker of sheet.markers) {
    const at = cueBeats(sheet.meter, marker) * STEPS_PER_BEAT;
    if (marker.kind !== "hit" || at > last) continue;
    const bar = lines.get("kick")![Math.floor(at / steps)]!;
    if (bar[at % steps] === REST) bar[at % steps] = firstToken(base.get("kick")!);
    // A ringing hat or snare one sixteenth earlier would cover the accent.
    const before = Math.ceil(at) - 1;
    if (before >= 0) for (const track of ["hats", "snare", ROLL_TRACK]) {
      const earlier = lines.get(track)![Math.floor(before / steps)]!;
      if (before % steps < earlier.length) earlier[before % steps] = REST;
    }
  }
}

/** Beat where the music resolves: the last downbeat, or halfway through a one-bar section that still has to play. */
function resolveBeat(sheet: CueSheet): number {
  const last = sheet.sections.at(-1)!;
  const start = (sheet.bars - 1) * sheet.meter;
  const drops = sheet.markers.filter((marker) => marker.kind === "drop").map((marker) => cueBeats(sheet.meter, marker))
    .filter((beat) => beat < sheet.bars * sheet.meter);
  return Math.max(start + (last.bars === 1 && last.role !== "outro" ? Math.floor(sheet.meter / 2) : 0), ...drops);
}

/** Replace everything after the resolve point with one ringing root, so the file ends on a decay instead of a cut. */
function resolveEnding({ steps, base, lines }: Grid, beat: number, bpm: number): void {
  const at = beat * STEPS_PER_BEAT;
  const from = at % steps;
  const rest = steps - from;
  // Leave the reverb return most of a second to fade when the bar is long enough.
  const fade = Math.ceil(0.8 * bpm / 60 * STEPS_PER_BEAT);
  const ring = Math.max(1, Math.min(Math.floor(rest * 0.6), rest - fade));
  for (const [track, bars] of lines) {
    const bar = bars[Math.floor(at / steps)]!;
    const token = ["kick", "bass", "melody"].includes(track) ? firstToken(base.get(track)!) : null;
    const tail = token === null ? restBar(rest) : track === "kick" ? [token, ...restBar(rest - 1)] : [ring > 1 ? `${token}@${ring}` : token,
      ...(rest > ring ? [rest - ring > 1 ? `${REST}@${rest - ring}` : REST] : [])];
    bar.splice(from, rest, ...tail);
  }
}

/** Fit an editable song to a cue sheet: the genre card supplies sounds and patterns, the sheet supplies form and accents. */
export function scoreSong(sheet: CueSheet, options: ScoreOptions): ScoreResult {
  const warnings = checkSheet(sheet, options);
  const lufs = options.lufs ?? DEFAULT_SCORE_LUFS;
  if (!Number.isFinite(lufs) || lufs < -30 || lufs > -6) input("lufs must be between -30 and -6");
  const card = getRecipe(options.genre);
  const song = newSong({ genre: options.genre, title: options.title ?? `${card.title} Score`,
    ...(options.key === undefined ? {} : { key: options.key }), ...(options.seed === undefined ? {} : { seed: options.seed }) });
  song.bpm = sheet.bpm;
  const steps = sheet.meter * STEPS_PER_BEAT;
  const base = new Map(song.tracks.filter((track) => track.pattern).map((track) => [track.id, readBars(track.pattern!, steps)]));
  for (const track of song.tracks) if (base.has(track.id)) track.pattern = writeBars(base.get(track.id)!)!;
  const grid: Grid = { sheet, steps, base, lines: new Map([...base.keys(), ROLL_TRACK].map((track) => [track, []])) };
  layRoles(song, grid);
  shapeDrops(grid);
  const beat = resolveBeat(sheet);
  resolveEnding(grid, beat, sheet.bpm);
  strikeHits(grid);

  const snare = song.tracks.find((track) => track.id === "snare")!;
  const roll: Track = { id: ROLL_TRACK, kind: "drums", instrument: snare.instrument, velocity: 0.45, gain: (snare.gain ?? 0) - 3,
    ...(snare.params ? { params: { ...snare.params } } : {}) };
  const rootMidi = 48 + noteToMidi(firstToken(base.get("bass")!)) % 12;
  // Cards balance their tracks around the kick, so the accents follow its fader.
  const kickGain = song.tracks.find((track) => track.id === "kick")?.gain ?? 0;
  const accents = accentTrack({ sheet, rootMidi, resolveBeat: beat, gain: kickGain - 3 });
  // An 808 rings on after its step, so its fader closes over the last bar instead of the file cutting it.
  const end = sheet.bars * sheet.meter;
  for (const track of song.tracks.filter((entry) => entry.instrument === "808")) {
    const level = track.gain ?? 0;
    track.automation = [{ target: "gain", points: [{ at: 0, value: level }, { at: beat + (end - beat) / 4, value: level }, { at: end, value: -60 }] }];
  }
  const originals = new Map(song.tracks.map((track) => [track.id, track.pattern ?? null]));
  song.sections = sheet.sections.map((section): Section => {
    const patterns: Record<string, string | null> = {};
    for (const [track, bars] of grid.lines) {
      const pattern = writeBars(bars.slice(section.bar - 1, section.bar - 1 + section.bars));
      if (pattern !== (originals.get(track) ?? null)) patterns[track] = pattern;
    }
    return { id: section.id, bars: section.bars, role: section.role, patterns };
  });
  if (song.sections.some((section) => section.patterns?.[ROLL_TRACK])) song.tracks.push(roll);
  song.tracks.push(accents.track);
  song.arrangement = sheet.sections.map((section) => ({ section: section.id }));
  song.tailSeconds = 0;
  song.master = { ...song.master, targetLufs: lufs };
  song.cues = { markers: sheet.markers.map(({ id, kind, bar, beat: at }) => ({ id, kind, bar, beat: at })),
    silences: sheet.silences.map(({ id, bar, beat: at, beats }) => ({ id, bar, beat: at, beats })) };
  if (song.tracks.some((track, index) => song.tracks.findIndex((other) => other.id === track.id) !== index)) {
    throw new Music2Error("E_INTERNAL", `recipe ${card.id} already uses a reserved track id (${ROLL_TRACK}, ${CUES_TRACK})`);
  }
  validateSong(song);
  return { song, warnings: [...warnings, ...accents.warnings] };
}
