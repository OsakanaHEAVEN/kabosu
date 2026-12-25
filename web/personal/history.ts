import { z } from "zod";
import { check, keys } from "../core";
import { compatibleRevision, empty, type Log } from "./plan";
import type { Pack } from "./pack";
const id = z.string().regex(/^[\w.-]+$/),
  pos = z.int().positive(),
  time = z.int().nonnegative();
const attempt = z.strictObject({
  uid: id,
  id,
  revision: pos,
  at: pos,
  choice: z.enum(keys).nullable(),
  key: z.enum(keys),
  first: z.boolean(),
  goal: pos.nullable(),
  ms: time.nullable(),
  audioMs: time,
  flag: z.boolean(),
  session: id,
  kind: z.enum(["通常", "再挑戦", "類題"]),
  afterReveal: z.boolean(),
});
const snapshot = z.strictObject({
  pack: id,
  version: pos,
  seen: z.array(id),
  saved: z.array(id),
  reveals: z.array(z.strictObject({ id, at: pos, revision: pos })),
  attempts: z.array(attempt),
  result: id.optional(),
});
export function snapshotLog(p: Pack, l: Log = empty()) {
  const { run, trail, ...data } = l;
  return snapshot.parse({ ...data, pack: p.id, version: p.version });
}
export function mergeLog(p: Pack | undefined, l: Log = empty(), raw: unknown) {
  const s = snapshot.parse(raw);
  check(
    p && p.id === s.pack && p.version >= s.version,
    "個人教材の版を確認してください",
  );
  check(!l.run, "中断中の個人演習を終了してください");
  const items = new Map(
    p.groups
      .filter((g) => g.part !== 2)
      .flatMap((g) => g.items)
      .map((q) => [q.id, q]),
  );
  const seen = new Set(s.seen);
  for (const k of [...s.seen, ...s.saved])
    check(items.has(k), "未登録の設問 " + k);
  const reveals = new Map(l.reveals.map((r) => [r.id + "@" + r.revision, r]));
  for (const r of s.reveals) {
    const q = items.get(r.id);
    check(
      q && q.revision >= r.revision && seen.has(r.id),
      "解説履歴が一致しません",
    );
    const k = r.id + "@" + r.revision;
    if (!reveals.has(k) || reveals.get(k)!.at > r.at) reveals.set(k, r);
  }
  const rows = new Map(l.attempts.map((r) => [r.uid, r]));
  for (const a of s.attempts) {
    const q = items.get(a.id);
    check(
      q &&
        seen.has(a.id) &&
        q.revision >= a.revision &&
        (!compatibleRevision(q, a.revision) || q.key === a.key) &&
        (!a.first || (!a.afterReveal && a.kind !== "再挑戦")),
      a.id + " 回答の不一致",
    );
    const was = rows.get(a.uid);
    check(
      !was || JSON.stringify(attempt.parse(was)) === JSON.stringify(a),
      "同じ履歴IDの内容が異なります",
    );
    rows.set(a.uid, a);
  }
  const attempts = [...rows.values()].sort((a, b) => a.at - b.at);
  const first = new Set<string>();
  for (const a of attempts)
    if (a.first) {
      check(!first.has(a.id), a.id + " 初見履歴が重複しています");
      first.add(a.id);
    }
  const result = l.result ?? s.result;
  check(
    !result || attempts.some((a) => a.session === result),
    "前回の結果が存在しません",
  );
  return {
    seen: [...new Set([...l.seen, ...s.seen])],
    saved: [...new Set([...l.saved, ...s.saved])],
    attempts,
    reveals: [...reveals.values()],
    result,
    ...(l.trail && { trail: l.trail }),
  } satisfies Log;
}

export function downloadBackup(
  core: object,
  lr: ReturnType<typeof snapshotLog>,
) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ ...core, lr })], { type: "application/json" }),
  );
  link.download = "kabosu-history-" + Date.now() + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
