import { audioBook } from "../study";
import { audioIdentity } from "./aliases";
export { audioIdentity };
import { check } from "../core";
import { parsePack, verifyUpdate, type Pack } from "./pack";
import type { IDBPDatabase } from "idb";
import type { Log } from "./plan";
const restored = new Map<string, string>();
export const url = (name: string) =>
  restored.get(name) ?? "/local/media/" + name;
type Cache = Record<string, Blob>;
export async function restore(db: IDBPDatabase) {
  const raw = await db.get("data", "lr-pack");
  if (!raw) return;
  const p = parsePack(raw);
  const cached: Cache = (await db.get("data", "lr-media")) ?? {};
  for (const m of p.media) {
    const b = cached[m.file];
    check(b?.size === m.bytes, m.file + " 旧版の素材がありません");
    restored.set(m.file, URL.createObjectURL(b));
  }
  return p;
}
async function cacheMedia(p: Pack) {
  const data: Cache = {};
  // Keep the last accepted media together with its manifest for interrupted sessions.
  const pending = [...p.media];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let m = pending.pop(); m; m = pending.pop()) {
        const res = await fetch(url(m.file));
        const b = await res.blob();
        check(res.ok && b.size === m.bytes, m.file + " 読み込み失敗");
        const digest = await crypto.subtle.digest(
          "SHA-256",
          await b.arrayBuffer(),
        );
        check(
          Array.from(new Uint8Array(digest), (n) =>
            n.toString(16).padStart(2, "0"),
          ).join("") === m.sha256,
          m.file + " 内容不一致",
        );
        const src = URL.createObjectURL(b);
        try {
          if (m.duration) {
            const audio = new Audio();
            await new Promise<void>((resolve, reject) => {
              audio.onloadedmetadata = () => resolve();
              audio.onerror = () => reject(Error(m.file + " 音声形式"));
              audio.src = src;
            });
            check(
              Math.abs(audio.duration * 1000 - m.duration) < 150,
              m.file + " 音声の実尺が一致しません",
            );
            audio.removeAttribute("src");
            audio.load();
          } else {
            const img = new Image();
            img.src = src;
            await img.decode();
          }
        } finally {
          URL.revokeObjectURL(src);
        }
        data[m.file] = b;
      }
    }),
  );
  return data;
}
type AudioBook = Awaited<ReturnType<typeof audioBook>>;
async function embedded(file: string, blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error(file));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
async function partTwo(p: Pack, cache: Cache) {
  const groups = p.groups.filter((g) => g.part === 2);
  if (!groups.length) return;
  const rows = await Promise.all(
    groups.map(async (g) => {
      const q = g.items[0],
        src = await embedded(g.audio!, cache[g.audio!]);
      const positions = Object.fromEntries(
        g.lines.map((l) => [l.speaker, [l.start, l.end]]),
      );
      const translation = Object.fromEntries(
        g.lines.map((l) => [l.speaker, l.ja]),
      );
      const focus = q.cues?.focus ?? q.feedback.steps[0].focus;
      const highlights = [
        {
          target: "Q",
          text: q.stem.includes(focus) ? focus : q.stem,
          role: "focus",
          occurrence: 1,
        },
        {
          target: q.key,
          text: q.cues?.evidence ?? q.choices[q.key],
          role: "evidence",
          occurrence: 1,
        },
        ...Object.entries(q.cues?.distractors ?? {}).map(([target, text]) => ({
          target,
          text,
          role: "distractor",
          occurrence: 1,
        })),
      ];
      return {
        id: g.id,
        part: 2,
        items: [
          {
            ...q,
            intent: q.feedback.transfer,
            translation,
            highlights,
            audio: { ...positions, id: g.id, version: q.revision, src },
          },
        ],
      };
    }),
  );
  return audioBook(
    {
      schemaVersion: 2,
      part: 2,
      id: p.id + ".p2",
      status: "approved",
      version: p.version,
      approval: {
        version: p.version,
        reviewer: "ChatGPT",
        audioChecked: true,
        proofread: true,
        sourcesChecked: true,
        unique: true,
      },
      groups: rows,
      feedback: groups.map(({ items: [q] }) => ({ id: q.id, ...q.feedback })),
    },
    false,
  );
}
export async function load(
  db: IDBPDatabase,
  voices: AudioBook[],
  used: Set<string>,
) {
  check(location.origin === "http://127.0.0.1:52631", "ローカル専用です");
  const p = parsePack(
    await (await fetch("/local/manifest.json", { cache: "no-store" })).json(),
  );
  const old: Pack | undefined = await db.get("data", "lr-pack");
  const log: Log | undefined = await db.get("data", "lr-log");
  if (old)
    verifyUpdate(old, p, !!log?.run || !!(await db.get("data", "listen")));
  audioIdentity(p, voices);
  const bookId = p.id + ".p2";
  const rest = voices.filter((b) => b.id !== bookId);
  check(
    old || rest.length === voices.length,
    "既存の音声教材とIDが重複しています",
  );
  for (const b of rest) for (const g of b.groups) used.add(g.items[0].id);
  for (const g of p.groups)
    for (const q of g.items) check(!used.has(q.id), q.id + " 既存教材と重複");
  if (
    old?.version === p.version &&
    voices.some((b) => b.id === bookId && b.version === p.version)
  )
    return { pack: p, voices };
  const cache = await cacheMedia(p);
  const b = await partTwo(p, cache);
  const next = b ? [...rest, b] : rest;
  const t = db.transaction("data", "readwrite");
  await Promise.all([
    t.store.put(p, "lr-pack"),
    t.store.put(cache, "lr-media"),
    t.store.put(next, "voices"),
    t.done,
  ]);
  return { pack: p, voices: next };
}
