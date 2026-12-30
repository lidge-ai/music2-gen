import { Music2Error, packageVersion } from "../shared/index.ts";
import { arrange } from "../song/index.ts";
import type { ResolvedSong } from "../song/index.ts";
import { MAX_SHEET_BARS, MAX_SHEET_SECTIONS, withSeconds } from "./cue-sheet.schema.ts";
import type { CueSection, CueSheet } from "./cue-sheet.schema.ts";

export interface CueExport { sheet: CueSheet; warnings: string[] }
const ID_LENGTH = 32;

function placementName(id: string, occurrence: number, taken: Set<string>): string {
  if (occurrence === 0) return id;
  for (let count = occurrence + 1; ; count++) {
    const suffix = `-${count}`;
    const name = id.slice(0, ID_LENGTH - suffix.length) + suffix;
    if (!taken.has(name)) return name;
  }
}

/** Names for sections in playing order: the first use of an id keeps it, repeats get `-2`, `-3`, and no other section's id is taken. */
export function sectionNames(ids: readonly string[], reserved: Iterable<string> = ids): string[] {
  const taken = new Set(reserved);
  const uses = new Map<string, number>();
  return ids.map((id) => {
    const count = uses.get(id) ?? 0;
    uses.set(id, count + 1);
    const name = placementName(id, count, taken);
    taken.add(name);
    return name;
  });
}

/** The cue sheet a song plays: one section per arrangement placement, its cues, and seconds derived from the bar grid. */
export function exportCueSheet(song: ResolvedSong, source: { file?: string; sha256?: string } = {}): CueExport {
  const placements = arrange(song);
  const bars = placements.reduce((sum, placement) => sum + placement.bars, 0);
  if (placements.length > MAX_SHEET_SECTIONS || bars > MAX_SHEET_BARS) {
    throw new Music2Error("E_INPUT", `a cue sheet holds ${MAX_SHEET_SECTIONS} sections and ${MAX_SHEET_BARS} bars; the song plays ${placements.length} and ${bars}`,
      { fix: "merge repeated sections or shorten the arrangement" });
  }
  const names = sectionNames(placements.map((placement) => placement.section), song.sections.map((section) => section.id));
  const warnings = [...new Set(placements.filter((placement) => !placement.role).map((placement) => placement.section))]
    .map((id) => `SECTION_ROLE_MISSING:${id}: exported as groove`);
  const sections = placements.map((placement, index): CueSection =>
    ({ id: names[index]!, role: placement.role ?? "groove", bar: placement.startBar + 1, bars: placement.bars }));
  return { warnings, sheet: withSeconds({ kind: "cue-sheet", version: 1, bpm: song.bpm, meter: song.meter.numerator, offset: 0, bars, durationS: 0,
    sections, markers: (song.cues?.markers ?? []).map((marker) => ({ ...marker })),
    silences: (song.cues?.silences ?? []).map((gap) => ({ ...gap })),
    source: { tool: "music2", version: packageVersion(), ...source } }) };
}
