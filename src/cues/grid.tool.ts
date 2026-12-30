/** Editing recipe patterns step by step: a pattern becomes bars of equal tokens, and bars become a pattern again. */
import { Music2Error } from "../shared/index.ts";

export const STEPS_PER_BEAT = 4;
export const REST = "~";
/** Parser bounds: pattern characters and the count of one `!n` repeat. */
const PATTERN_LIMIT = 4000;
const REPEAT_LIMIT = 64;
export type Bar = string[];

function split(text: string): string[] {
  const tokens: string[] = [];
  let depth = 0; let token = "";
  for (const char of text.trim()) {
    if ("[<".includes(char)) depth++;
    if ("]>".includes(char)) depth--;
    if (depth === 0 && /\s/.test(char)) { if (token) tokens.push(token); token = ""; }
    else token += char;
  }
  if (token) tokens.push(token);
  return tokens;
}

/**
 * Read a recipe pattern as a cycle of bars, each with one token per sixteenth note. A few card hat lines spell only the
 * first 14 of 16 steps, which would play seven even hats across the bar; their figure is continued to a full bar here.
 */
export function readBars(pattern: string, steps: number): Bar[] {
  const outer = split(pattern);
  const cycle = outer.length === 1 && outer[0]!.startsWith("<") && outer[0]!.endsWith(">") ?
    split(outer[0]!.slice(1, -1)).map((item) => split(item.startsWith("[") && item.endsWith("]") ? item.slice(1, -1) : item)) : [outer];
  for (const bar of cycle) if (bar.length === steps - 2) bar.push(...bar.slice(0, 2));
  for (const bar of cycle) if (bar.length !== steps || bar.some((token) => /[!@,|/]/.test(token.replace(/\[.*\]|<.*>/g, "")))) {
    throw new Music2Error("E_INTERNAL", `recipe pattern is not a ${steps}-step grid: ${pattern}`);
  }
  return cycle;
}

export function restBar(steps: number): Bar { return Array<string>(steps).fill(REST); }

/** Join runs of rests, for sections whose spelled-out grid would exceed the parser's length limit. */
function compact(bar: Bar): string {
  const out: string[] = [];
  for (let i = 0; i < bar.length;) {
    let run = 0;
    while (bar[i + run] === REST) run++;
    if (run > 1) { out.push(`${REST}@${run}`); i += run; } else out.push(bar[i++]!);
  }
  return out.join(" ");
}

function cycleOf(bars: string[]): string {
  let period = 1;
  while (period < bars.length && !bars.every((bar, index) => bar === bars[index % period])) period++;
  const items = bars.slice(0, period);
  if (items.length === 1) return items[0]!;
  const runs: string[] = [];
  for (let i = 0; i < items.length;) {
    let count = 1;
    while (count < REPEAT_LIMIT && items[i + count] === items[i]) count++;
    const text = items[i]! === REST ? REST : `[${items[i]!}]`;
    runs.push(count > 1 ? `${text}!${count}` : text);
    i += count;
  }
  return `<${runs.join(" ")}>`;
}

/** Shortest pattern that plays these bars in order; null when they are all silent. */
export function writeBars(bars: readonly Bar[]): string | null {
  const silent = (bar: Bar): boolean => bar.every((token) => token.startsWith(REST));
  if (bars.every(silent)) return null;
  const full = cycleOf(bars.map((bar) => silent(bar) ? REST : bar.join(" ")));
  if (full.length <= PATTERN_LIMIT) return full;
  const short = cycleOf(bars.map((bar) => silent(bar) ? REST : compact(bar)));
  if (short.length <= PATTERN_LIMIT) return short;
  throw new Music2Error("E_INPUT", `a ${bars.length}-bar section changes too often for one pattern`, { fix: "split the section in the cue sheet" });
}
