import type { StereoBuffer } from "../audio-io/index.ts";
import { cueBeats } from "../song/song-cues.schema.ts";
import type { ResolvedCues } from "../song/song-cues.schema.ts";

/** Click-free ramp at each edge of a silence, inside its window. */
export const SILENCE_RAMP_MS = 5;

export interface SilenceWindow {
  silences: ResolvedCues["silences"]; meter: number; bpm: number;
  /** Song time of frame zero, for bar crops. */
  startSeconds: number;
  /** Frames before the effects tail begins. */
  bodyFrames: number;
  loop: boolean;
}

/** Frame ranges of the silences in song order. Touching or overlapping ones join, so no sound slips through between them. */
function joined(window: SilenceWindow, rate: number): { start: number; end: number }[] {
  const frame = (beats: number): number => Math.round((beats * 60 / window.bpm - window.startSeconds) * rate);
  const ranges: { start: number; end: number }[] = [];
  const sorted = window.silences.map((gap) => ({ from: cueBeats(window.meter, gap), beats: gap.beats })).sort((a, b) => a.from - b.from);
  for (const { from, beats } of sorted) {
    const range = { start: frame(from), end: frame(from + beats) };
    const last = ranges.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else ranges.push(range);
  }
  return ranges;
}

/**
 * Mute each cue silence in place. A window that starts outside the rendered body is clipped to it. A window that reaches the
 * end of the body also holds through the effects tail, because no later music brings the mix back; a loop has no tail and
 * always ramps up again into its first bar.
 */
export function muteSilences(audio: StereoBuffer, window: SilenceWindow): void {
  const rate = audio.sampleRate;
  const frames = audio.left.length;
  for (const { start, end } of joined(window, rate)) {
    if (end <= 0 || start >= window.bodyFrames) continue;
    // Body length is rounded up to a frame, so allow for that rounding when testing the last beat.
    const hold = !window.loop && end >= window.bodyFrames - 1;
    const ramp = Math.max(1, Math.min(Math.round(rate * SILENCE_RAMP_MS / 1000), Math.floor((end - start) / 2)));
    const stop = Math.min(frames, hold ? frames : end);
    for (let frame = Math.max(0, start); frame < stop; frame++) {
      const fadeOut = frame - start < ramp ? 0.5 + 0.5 * Math.cos(Math.PI * (frame - start + 1) / ramp) : 0;
      const left = end - frame;
      const fadeIn = !hold && left <= ramp ? 0.5 + 0.5 * Math.cos(Math.PI * left / ramp) : 0;
      const gain = Math.max(fadeOut, fadeIn);
      audio.left[frame] = audio.left[frame]! * gain;
      audio.right[frame] = audio.right[frame]! * gain;
    }
  }
}
