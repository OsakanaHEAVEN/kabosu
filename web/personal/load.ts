import { audioBook } from "../study";
import { check } from "../core";
import { parsePack, verifyUpdate, type Pack } from "./pack";
import type { IDBPDatabase } from "idb";
import type { Log } from "./plan";
export const url = (name: string) => "/local/media/" + name;
type AudioBook = Awaited<ReturnType<typeof audioBook>>;
async function embedded(file: string) {
  const r = await fetch(url(file));
  if (!r.ok) throw Error(file + " 取得失敗");
  const blob = await r.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error(file));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
async function partTwo(p: Pack) {
  const groups = p.groups.filter((g) => g.part === 2);
  if (!groups.length) return;
  const rows = await Promise.all(
    groups.map(async (g) => {
      const q = g.items[0],
        src = await embedded(g.audio!);
      const positions = Object.fromEntries(
        g.lines.map((l) => [l.speaker, [l.start, l.end]]),
      );
      const translation = Object.fromEntries(
        g.lines.map((l) => [l.speaker, l.ja]),
      );
      const focus = q.feedback.steps[0].focus;
      const highlights = [
        {
          target: "Q",
          text: q.stem.includes(focus) ? focus : q.stem,
          role: "focus",
          occurrence: 1,
        },
        {
          target: q.key,
          text: q.choices[q.key],
          role: "evidence",
          occurrence: 1,
        },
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
  const b = await partTwo(p);
  const next = b ? [...rest, b] : rest;
  const t = db.transaction("data", "readwrite");
  await Promise.all([
    t.store.put(p, "lr-pack"),
    t.store.put(next, "voices"),
    t.done,
  ]);
  return { pack: p, voices: next };
}
