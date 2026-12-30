# Score to picture

Use this when the timing comes from somewhere else: a film cut, a trailer, a product video, a game cutscene. For music that sets its own form, start from `new` instead.

A cue sheet (`schema/cue-sheet.v1.json`) carries the timing in both directions. Bars and beats start at 1, `beat` counts quarter notes in steps of 0.25, and seconds are derived from `bpm`. Sections follow each other without gaps. A marker is a `drop` (the main lift), a `hit` (one accent) or a `riser`, whose position is where the build-up ends. A silence is a window in which the music stops, tails included.

```json
{
  "kind": "cue-sheet", "version": 1, "bpm": 124, "bars": 8,
  "sections": [
    { "id": "open", "role": "intro", "bar": 1, "bars": 2 },
    { "id": "turn", "role": "build", "bar": 3, "bars": 2 },
    { "id": "reveal", "role": "hook", "bar": 5, "bars": 3 },
    { "id": "end", "role": "outro", "bar": 8, "bars": 1 }
  ],
  "markers": [{ "id": "lift", "kind": "riser", "bar": 5 }, { "id": "drop", "kind": "drop", "bar": 5 }],
  "silences": [{ "id": "breath", "bar": 4, "beat": 4, "beats": 1 }]
}
```

```sh
music2 score cues.plan.json --genre house -o song.json --json
music2 render song.json -o score.wav --json
music2 cues song.json --against cues.plan.json --wav score.wav --json
music2 cues song.json -o cues.json --json
```

Choose a genre whose BPM range contains the sheet's `bpm`. Outside it `score` still works and returns a `BPM_OUTSIDE_CARD` warning; the patterns were written for the card's range. All cards are in 4/4.

## Edit the song and keep the cues true

`score` writes an ordinary song. Change sounds, patterns, levels and effects freely. Three things hold absolute positions and move together:

- `cues.markers` and `cues.silences`, in bars and beats of the whole arrangement;
- the notes on the `cues` track, which are the risers and accents, in beats from the start: `(bar - 1) * 4 + beat - 1`. A riser note ends on its marker, so its `start` is the marker's beat minus its `length`;
- `gain` lanes that close a track at the end: the bass on 808 songs, and the `cues` track when a hit comes after the last chord.

To move a drop, change its marker, its `impact` and `subdrop` notes and the riser that ends on it, then the kick and bass patterns around it. To lengthen a section, change its `bars`, then add the same amount to every marker, silence, `cues` note and automation point after it. Section patterns written as `<[...] [...]>` hold one entry per bar, so add an entry there too. `new --use` presets refuse a song with cues, because rearranging it would leave them behind.

After an edit, run the check again. When the change is intended, export the sheet with `cues -o` and let the picture follow it.

## What the check proves

`--against` alone compares structure: tempo, meter, bar count, sections, markers and silences. `--wav` also measures the file:

| Check | Passes when |
| --- | --- |
| Length | The WAV is at least as long as the sheet. |
| Silence | RMS is at or below -50 dBFS, leaving out 10 ms at each edge because the 5 ms ramps lie inside the window. |
| Hit, drop | An onset lies within `--tolerance-ms` (default 30). |
| Drop | Up to one bar after it is at least 1 dB louder than up to one bar before it, or holds 3 dB more of its energy above 2 kHz. A silence before the drop is not counted as "before". |

It does not prove that the music sounds good, that a listener takes the onset for the accent, or that a riser is audible: a dense pattern can supply an onset close to a misplaced hit (in a test on all cards, 12% of positions halfway between sixteenths were still accepted at 20 ms), and risers are compared as data only. Two drops less than about two bars apart leave short windows, and the second may fail to measure as a lift; so may a drop in the last bar, where the music is already ringing out. A hit on the downbeat after the last bar cannot sound and is listed under `skipped`. Listen before delivery.
