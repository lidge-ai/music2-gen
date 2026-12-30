import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { parseCueSheet } from "../cues/index.ts";
import type { CueSheet } from "../cues/index.ts";
import { Music2Error } from "../shared/index.ts";
import { jsonErrorLocation } from "../song/index.ts";
import { assertDistinct, commitNoReplace, commitReplace, stage } from "./files.ts";

export async function loadCueSheet(path: string): Promise<CueSheet> {
  const { value } = await readJson(path, "cue sheet");
  return parseCueSheet(value, path);
}

/** Decoded JSON with the hash of the exact bytes read. */
export async function readJson(path: string, label: string): Promise<{ value: unknown; sha256: string }> {
  let bytes: Buffer;
  try { bytes = await readFile(path); }
  catch (cause) {
    const missing = (cause as NodeJS.ErrnoException).code === "ENOENT";
    throw new Music2Error(missing ? "E_NOT_FOUND" : "E_INPUT", missing ? `${label} not found: ${path}` : `cannot read ${label}: ${path}`,
      { details: { path }, cause });
  }
  const source = bytes.toString("utf8");
  try { return { value: JSON.parse(source) as unknown, sha256: createHash("sha256").update(bytes).digest("hex") }; }
  catch (cause) {
    throw new Music2Error("E_INPUT", `invalid JSON in ${path}`, { details: { path, ...jsonErrorLocation(source) }, cause });
  }
}

/** Write one JSON file through a staged copy; an existing file is kept unless force is set. */
export async function writeJson(path: string, value: unknown, inputs: string[], force: boolean): Promise<void> {
  await assertDistinct(inputs, [path]);
  const item = stage(path);
  try {
    try { await writeFile(item.temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" }); }
    catch (cause) { throw new Music2Error("E_ACCESS", `cannot write output: ${path}`, { details: { path }, cause }); }
    if (force) await commitReplace([item]);
    else {
      try { await commitNoReplace([item]); }
      catch (cause) {
        if (!(cause instanceof Music2Error)) throw cause;
        throw new Music2Error("E_ACCESS", cause.message, { details: { path }, cause, fix: "choose a new path or pass --force" });
      }
    }
  } finally { await rm(item.temporary, { force: true }); }
}
