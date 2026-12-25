import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { parsePack } from "./pack.ts";
const dir = process.argv[2];
const p = parsePack(
  JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")),
);
for (const file of p.media) {
  const b = readFileSync(join(dir, "media", file.file));
  if (
    file.bytes !== b.length ||
    createHash("sha256").update(b).digest("hex") !== file.sha256
  )
    throw Error("参照不一致 " + file.file);
}
console.log(
  "版",
  p.version,
  "設問数",
  p.groups.flatMap((g) => g.items).length,
  "メディア数",
  p.media.length,
);
