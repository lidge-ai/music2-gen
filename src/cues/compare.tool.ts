import type { CueSheet } from "./cue-sheet.schema.ts";
import { sectionNames } from "./export.tool.ts";

/** `planned` comes from the given sheet, `actual` from the song; null means the item is missing on that side. */
export interface CueDifference { path: string; planned: string | number | null; actual: string | number | null }

function compareItems<T extends { id: string }>(name: string, fields: readonly (keyof T & string)[],
  planned: readonly T[], actual: readonly T[]): CueDifference[] {
  const differences: CueDifference[] = [];
  const found = new Map(actual.map((item) => [item.id, item]));
  for (const item of planned) {
    const other = found.get(item.id);
    if (!other) { differences.push({ path: `${name}.${item.id}`, planned: item.id, actual: null }); continue; }
    for (const field of fields) if (item[field] !== other[field]) {
      differences.push({ path: `${name}.${item.id}.${field}`, planned: item[field] as string | number, actual: other[field] as string | number });
    }
  }
  const wanted = new Set(planned.map((item) => item.id));
  for (const item of actual) if (!wanted.has(item.id)) differences.push({ path: `${name}.${item.id}`, planned: null, actual: item.id });
  return differences;
}

/**
 * Authoritative fields only. Sections tile the bar line, so a longer section is reported once as its bar count and the total,
 * not again for every later section it pushes back. Derived seconds follow from these fields.
 */
export function compareCueSheets(planned: CueSheet, actual: CueSheet): CueDifference[] {
  const differences: CueDifference[] = [];
  for (const field of ["bpm", "meter", "offset", "bars"] as const) {
    if (planned[field] !== actual[field]) differences.push({ path: field, planned: planned[field], actual: actual[field] });
  }
  // A sheet may repeat a section id; number it the way an exported song does before matching by id.
  const named = (sheet: CueSheet): CueSheet["sections"] => {
    const names = sectionNames(sheet.sections.map((section) => section.id));
    return sheet.sections.map((section, index) => ({ ...section, id: names[index]! }));
  };
  const sections = compareItems("sections", ["role", "bars"], named(planned), named(actual));
  const order = (sheet: CueSheet): string => named(sheet).map((section) => section.id).join(" ");
  const missing = sections.some((entry) => entry.planned === null || entry.actual === null);
  if (!missing && order(planned) !== order(actual)) sections.push({ path: "sections", planned: order(planned), actual: order(actual) });
  return [...differences, ...sections, ...compareItems("markers", ["kind", "bar", "beat"], planned.markers, actual.markers),
    ...compareItems("silences", ["bar", "beat", "beats"], planned.silences, actual.silences)];
}
