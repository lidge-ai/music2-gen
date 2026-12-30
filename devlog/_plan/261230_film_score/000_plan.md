# 000 — Score to picture

**Goal.** Let a picture editor hand music2 a timing plan and get back an editable song that fits it, then read the timing back from the song. vid2 is the first user; the shared contract is `schema/cue-sheet.v1.json`.

**Class.** C4: public CLI output and an addition to Song v1.

## Work

| Part | Files |
| --- | --- |
| Optional `cues` on Song v1; silences muted in the mix, stems and returns | `src/song/song-cues.schema.ts`, `src/render/silence.tool.ts` |
| Cue sheet, export, comparison, measurement, score builder | `src/cues/` |
| `music2 score`, `music2 cues` | `src/cli/commands/` |

## Decisions where the contract was open

| Question | Choice |
| --- | --- |
| A silence that ends on the last bar line, with an effects tail after it | It holds through the tail. Otherwise reverb would return after the final silence. |
| Tail of a bar crop | Only silences that overlap the cropped bars apply. |
| Loop songs | Supported: silences are applied after the tail wraps onto the first bar. |
| Edges of a measured silence | 10 ms are left out at each side, because the 5 ms ramps lie inside the window. |
| Master inserts | The mix is muted before them for the stem sum, and again after them so that they cannot ring into the window. |
| Song section without a role | Exported as `groove` with a `SECTION_ROLE_MISSING` warning. |
| Sheet `offset` other than 0 | `score` refuses it: a song has no leading time. |
| Repeated section ids in a sheet | Valid as a sheet, as in vid2. `score` refuses them, because a song cannot repeat an id; a comparison numbers them the way an export does. |
| Silences that touch or overlap | Muted as one window, without ramps where they meet. |
| A hit or drop inside a silence | `score` refuses it, because it could not be heard. |
| A marker on the downbeat after the last bar | Kept as data. `score` warns and the measurement skips it. |
| A longer section in a comparison | Reported as its `bars` and the total, not again as a shift of every later section. |
| Editable DAW exports | Silences are render-only; ProjectIR, MIDI, ALS and DAWproject carry `CUE_SILENCES_RENDER_ONLY`. |

## Limits

- Whether the result sounds good was not judged by a listener. Levels, onsets and structure were measured.
- The master reaches its loudness target before the limiter, as in every music2 render; scored songs measured 0.6 to 1.9 LU below -14.
- Two drops less than about two bars apart, or a drop in the last bar, can fail the lift check.
- Onsets are matched by time only. At 20 ms tolerance, 40 of 336 positions halfway between sixteenths, where nothing was planned, were accepted.
