import { readFileSync } from "node:fs";
import { parseBook, indexBooks } from "./core.ts";
const paths = process.argv.slice(2);
if (!paths.length) throw Error("教材JSONを指定してください");
const approved = paths.map((p) =>
  parseBook(JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, ""))),
);
console.log("検証通過", indexBooks(approved).size, "問");
