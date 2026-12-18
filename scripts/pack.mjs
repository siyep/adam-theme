// Recompress only the files accepted by the SDK. No edits to the built assets.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { deepStrictEqual } from "node:assert";
import { Zip, ZipPassThrough, unzipSync } from "fflate";
import { deflateAsync } from "@gfx/zopfli";

const { id, version } = JSON.parse(await readFile("manifest.json", "utf8"));
const input = await readFile(`out/${id}-${version}.zip`);
const files = unzipSync(input);
const chunks = [];
const zip = new Zip((error, chunk) => {
  if (error) throw error;
  chunks.push(chunk);
});
for (const [name, data] of Object.entries(files)) {
  const compressed = await deflateAsync(data, { numiterations: 25 });
  const entry = new ZipPassThrough(name);
  entry.compression = 8;
  entry.mtime = new Date(1980, 0, 1);
  entry.os = 3;
  entry.attrs = 0o100644 << 16;
  entry.process = () => entry.ondata(null, compressed, true);
  zip.add(entry);
  entry.push(data, true);
}
zip.end();
const output = Buffer.concat(chunks);
deepStrictEqual(unzipSync(output), files);
const path = `out/Adam-${version}.zip`;
await writeFile(path, output);
console.log(path, output.length, "bytes", createHash("sha256").update(output).digest("hex"));
