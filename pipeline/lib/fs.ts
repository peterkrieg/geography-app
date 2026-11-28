import { readFile, writeFile, access, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";

export const readText = (p: string) => readFile(p, "utf8");
export const readJson = async <T = any>(p: string): Promise<T> => JSON.parse(await readText(p));
export const exists = (p: string) => access(p).then(() => true, () => false);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Write a string, bytes, or a fetch Response body to disk, creating parent dirs. */
export async function write(p: string, data: string | Uint8Array | Response) {
  await mkdir(dirname(p), { recursive: true });
  if (data instanceof Response) {
    await pipeline(Readable.fromWeb(data.body as any), createWriteStream(p));
  } else {
    await writeFile(p, data);
  }
}
