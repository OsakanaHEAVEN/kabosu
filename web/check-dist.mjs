import { readdirSync, readFileSync, lstatSync } from "node:fs";
import assert from "node:assert/strict";

assert(lstatSync("dist").isDirectory());
assert.deepEqual(readdirSync("dist").sort(), ["assets", "index.html"]);
assert(lstatSync("dist/assets").isDirectory());
const assets = readdirSync("dist/assets");
assert.equal(assets.length, 1);
assert.match(assets[0], /^index-[\w-]+\.js$/);
for (const file of ["dist/index.html", "dist/assets/" + assets[0]]) {
  assert(lstatSync(file).isFile());
  const source = readFileSync(file, "utf8");
  assert.doesNotMatch(source, /Maintenance staff \{\{gap\}\} inspect the backup generators|dev-16|github_pat_|gh[pousr]_[\w]{30,}|-----BEGIN [^\n]*PRIVATE KEY-----|"attemptId"\s*:\s*"[0-9a-f]{8}-/);
}
