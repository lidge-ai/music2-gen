# Cues — Structure & Functions

Score to picture: read a cue sheet, fit a song to it, export the sheet a song plays, and check a song and WAV against one.

## File Tree

```text
src/cues/
├── index.ts                 # feature boundary
├── cue-sheet.schema.ts      # types, JSON Schema copy, relational rules, derived seconds, drop windows
├── cue-sheet.test.ts        # equality with schema/cue-sheet.v1.json, defaults, rules, seconds
├── export.tool.ts           # resolved song to cue sheet
├── compare.tool.ts          # authoritative-field differences between two sheets
├── measure.tool.ts          # silences, onsets and drop lifts in a WAV
├── grid.tool.ts             # recipe pattern to 16-step bars and back
├── score.tool.ts            # section density, drops, ending, song assembly
├── score-accents.tool.ts    # the `cues` track: risers, impacts, ending hit
└── *.test.ts                # colocated cases
```

## Module Responsibility

`schema/cue-sheet.v1.json` is the published contract and is shared byte for byte with vid2. `CUE_SHEET_JSON_SCHEMA` repeats it for the runtime validator, and a test requires both to be equal. Relational position rules live in `src/song/song-cues.schema.ts` and serve `Song.cues` and cue sheets alike.

`scoreSong` calls `newSong` for sounds, key and seed, and `buildSongArrangement` once per section for the card's own mutes. It then edits the result as 16-step bars:

1. Roles set density. Intro and outro keep hats and an answering melody (the outro adds a downbeat kick); a breakdown keeps the melody; a build drops the bass and snare and adds a snare roll that doubles its rate at half and three quarters; hook and groove play every card track; verse and bridge follow the card.
2. The bar before each drop loses drums and bass. From the drop, kick and bass play to the end of the section and for at least four beats, whatever the role.
3. The last bar, or the second half of a one-bar final section that is not an outro, becomes one held root with an impact whose decay fits the time left. An 808 also gets a closing gain lane, because it rings past its step.
4. The kick joins every hit that leaves it 0.3 s to die away, and hats, snare and roll leave the sixteenth before the hit free. When a hit comes after the final chord, the `cues` track closes its fader over the remaining time.

`grid.tool.ts` continues 14-step hat lines to 16 steps. The boom_bap, drill_ny and trap cards spell their hats two steps short, which plays seven even hats against a 16-step beat; the cards themselves are unchanged.

## Key Function Signatures

| Export | Purpose |
| --- | --- |
| `parseCueSheet(value: unknown, label?: string): CueSheet` | Validate, fill defaults; `E_SCHEMA` with issue paths. |
| `withSeconds(sheet: CueSheet): CueSheet` | Recompute derived seconds, rounded to a microsecond. |
| `dropWindows(sheet, drop): DropWindows` | Beats compared before and after a drop; shared by scoring and measuring. |
| `exportCueSheet(song: ResolvedSong, source?): CueExport` | One section per placement, `-2`, `-3` for repeats. |
| `compareCueSheets(planned, actual): CueDifference[]` | `{path, planned, actual}`; section starts are implied by bar counts and not repeated. |
| `measureCues(sheet, audio, toleranceMs?): CueMeasurement` | Measured silences, accents and skipped checks. |
| `scoreSong(sheet, options): ScoreResult` | Song plus warnings; pure and deterministic. |

## Dependencies

- `src/song`, `src/recipes`, `src/pattern`, `src/shared`
- `src/sampler` onset detection, `src/analyze` band shares, `src/render/fx` field validation and filters

## Dependents

- `src/cli/commands/score.ts`, `src/cli/commands/cues.ts`, `src/index.ts`

## Sync Checklist

- [ ] Change `schema/cue-sheet.v1.json` only together with vid2.
- [ ] Keep measurement limits equal in `measure.tool.ts`, `docs/cli.md` and `skills/music2/references/film-score.md`.
- [ ] A new recipe card needs `kick`, `snare`, `hats`, `bass` and `melody` tracks on a 16-step grid; the score tests cover every card.
