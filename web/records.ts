import { check } from "./core";
import { records, type Records } from "./study";

export function combineRecords(existing: Records, incoming?: Records): Records {
  function combine<T extends { uid: string; at: number }>(rows: T[]) {
    const byId = new Map<string, T>();
    for (const x of rows) {
      const prev = byId.get(x.uid);
      check(
        !prev || JSON.stringify(prev) === JSON.stringify(x),
        "同じ音声・練習履歴IDの内容が異なります",
      );
      byId.set(x.uid, x);
    }
    return [...byId.values()].sort((a, b) => a.at - b.at);
  }
  const parsed = records.parse({
    shown: [...existing.shown, ...(incoming?.shown ?? [])],
    practice: [...existing.practice, ...(incoming?.practice ?? [])],
    audio: [...existing.audio, ...(incoming?.audio ?? [])],
  });
  const shown = [
    ...new Map(parsed.shown.map((x) => [JSON.stringify(x), x])).values(),
  ];
  const practice = combine(parsed.practice);
  const audio = combine(parsed.audio);
  const prior = new Set<string>();
  for (const x of audio) {
    if (
      x.first &&
      (prior.has(x.id) ||
        practice.some(
          (p) => p.id === x.id && p.event !== "bookmark" && p.at < x.at,
        ) ||
        shown.some(
          (s) =>
            s.id === x.id &&
            s.at < x.at &&
            (s.source?.id ?? s.id) !== (x.source?.id ?? x.id),
        ))
    ) {
      x.source ??= {
        id: x.id,
        book: x.book,
        revision: x.revision,
        version: x.version,
        first: true,
      };
      x.first = false;
    }
    prior.add(x.id);
  }
  return { shown, practice, audio };
}

export function markSeen(seen: Set<string>, rec: Records) {
  for (const x of rec.shown) seen.add(x.id);
  for (const x of rec.audio) seen.add(x.id);
  for (const x of rec.practice) if (x.event !== "bookmark") seen.add(x.id);
}
