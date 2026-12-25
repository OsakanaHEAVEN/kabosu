// Run beside app/ and local/ in the extracted Windows package only.
import { createServer } from "node:http";
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
const root = fileURLToPath(new URL(".", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".mp3": "audio/mpeg",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
};
const origin = "http://127.0.0.1:52631";
const entries = new Map();
function add(route, path) {
  if (!lstatSync(path).isFile() || !Object.hasOwn(types, extname(path)))
    throw Error("Unexpected file: " + route);
  const buf = readFileSync(path);
  entries.set(route, { buf, type: types[extname(path)] });
  return buf;
}
for (const path of ["app", "app/assets", "local", "local/media"]) {
  if (!lstatSync(join(root, path)).isDirectory())
    throw Error("Missing directory " + path);
}
add("/", join(root, "app", "index.html"));
for (const name of readdirSync(join(root, "app/assets"))) {
  if (/^[\w.-]+\.(js|css)$/.test(name))
    add("/assets/" + name, join(root, "app/assets", name));
}
const manifest = JSON.parse(
  add("/local/manifest.json", join(root, "local", "manifest.json")).toString(
    "utf8",
  ),
);
if (
  manifest.schemaVersion !== 3 ||
  manifest.version !== manifest.approval.version
)
  throw Error("Invalid pack");
for (const m of manifest.media) {
  if (!/^[\w-]+\.(mp3|webp|png|jpg)$/.test(m.file))
    throw Error("Invalid filename");
  const buf = add("/local/media/" + m.file, join(root, "local/media", m.file));
  if (
    buf.length !== m.bytes ||
    createHash("sha256").update(buf).digest("hex") !== m.sha256
  )
    throw Error("Damaged media " + m.file);
}
const server = createServer((req, res) => {
  const deny = (n) => {
    res.writeHead(n);
    res.end();
  };
  const { host, origin: from, "sec-fetch-site": site } = req.headers;
  if (
    host !== "127.0.0.1:52631" ||
    (from && from !== origin) ||
    (site && !["none", "same-origin"].includes(site))
  )
    return deny(403);
  if (req.method !== "GET" && req.method !== "HEAD") return deny(405);
  const entry = entries.get(req.url);
  if (!entry) return deny(404);
  const { buf, type } = entry;
  const headers = {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; connect-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
  };
  let start = 0,
    end = buf.length - 1;
  if (req.headers.range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (!m) return deny(416);
    start = Number(m[1]);
    if (m[2]) end = Math.min(end, Number(m[2]));
    if (start > end) return deny(416);
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + buf.length;
  }
  res.writeHead(req.headers.range ? 206 : 200, {
    ...headers,
    "Content-Length": end - start + 1,
  });
  res.end(req.method === "HEAD" ? undefined : buf.subarray(start, end + 1));
});
server.on("error", (e) => {
  console.error(
    e.code === "EADDRINUSE"
      ? "Port already in use. Close the previous server before starting."
      : e,
  );
  process.exitCode = 1;
});
server.listen(52631, "127.0.0.1", () => {
  console.log("kabosu   " + origin + "   Close this window to stop.");
  if (process.platform === "win32" && !process.argv.includes("--no-open"))
    spawn("rundll32.exe", ["url.dll,FileProtocolHandler", origin + "/"], {
      windowsHide: true,
    });
});
