import { z } from "zod";
export const keys = ["A", "B", "C", "D"] as const;
const key = z.enum(keys),
  str = z.string().refine((v) => !!v.trim()),
  id = z.string().regex(/^[A-Za-z0-9_.-]+$/),
  int = z.int().positive();
const item = z.object({
  id,
  revision: int,
  skillId: id,
  familyId: id,
  basis: z.enum(["構造", "意味・語法"]).optional(),
  heldReason: str.optional(),
  compatibleFrom: int.optional(),
  intent: str.optional(),
  completed: str.optional(),
  translation: str.optional(),
  level: str,
  stem: z.string(),
  gapId: id.optional(),
  choices: z.record(key, str),
  key,
});
const group = z.object({
  id,
  part: z.union([z.literal(5), z.literal(6), z.literal(7)]),
  documents: z.array(z.object({ id, text: str })),
  items: z.array(item).min(1),
});
const explanation = z.strictObject({
  id,
  summary: str,
  steps: z
    .array(
      z.object({ focus: z.union([str, z.array(key).min(1).max(4)]), why: str }),
    )
    .min(2)
    .max(4),
  wrong: z.partialRecord(key, str),
  transfer: str,
});
const schema = z.object({
  id,
  version: int,
  status: z.enum(["development", "unreviewed", "reviewed", "approved"]),
  groups: z.array(group).min(1),
  feedback: z.array(explanation),
  approval: z
    .object({
      editor: str,
      reviewer: z.enum(["Muse", "ChatGPT"]),
      version: int,
      unique: z.literal(true),
      sourcesChecked: z.literal(true),
      proofread: z.literal(true),
    })
    .optional(),
});
export type Book = z.infer<typeof schema>;
export type Key = z.infer<typeof key>;
export type Question = z.infer<typeof item> & {
  group: z.infer<typeof group>;
  feedback: z.infer<typeof explanation>;
  book: string;
  version: number;
};
export const attempt = z.object({
  attemptId: id,
  sessionId: id,
  groupId: id,
  itemId: id,
  book: id,
  version: int,
  revision: int,
  skillId: id,
  level: str,
  order: int,
  choice: key.nullable(),
  answer: key,
  ms: z.int().nonnegative(),
  flag: z.boolean(),
  at: int,
  mode: z.enum(["通常", "実戦", "類題"]),
  first: z.boolean().optional(),
  visit: id,
});
export type Attempt = z.infer<typeof attempt>;
export const backup = z.object({
  format: z.literal("kabosu-1"),
  history: z.array(attempt),
  blocked: z.array(id),
});
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg);
}
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\{\{.*?\}\}|_{2,}|-{3,}/g, "_")
    .replace(/\s+/g, "");
function unique(values: string[], label: string) {
  check(new Set(values).size === values.length, label + " が重複しています");
}
export function parseBook(raw: unknown, dev = false) {
  const input = raw as { schemaVersion?: number; part?: number };
  check(
    input?.schemaVersion === undefined || input.schemaVersion === 2,
    "未対応の教材版",
  );
  const legacy = schema.extend({
    groups: z
      .array(
        group.extend({
          items: z.array(item.extend({ familyId: id.optional() })).min(1),
        }),
      )
      .min(1),
  });
  if (input?.schemaVersion === undefined) {
    const old = legacy.safeParse(raw);
    if (old.success) {
      for (const g of old.data.groups)
        for (const q of g.items) q.familyId ??= q.id;
      raw = old.data;
    }
  }
  const r = schema.safeParse(raw);
  if (!r.success)
    throw Error("教材の形式エラー " + r.error.issues[0].path.join("."));
  const b = r.data;
  check(
    dev ? b.status === "development" : b.status === "approved",
    "教材区分 " + b.status + " は取込対象外です",
  );
  check(
    dev || b.approval?.version === b.version,
    "承認記録または版が不一致です",
  );
  if (input.schemaVersion === 2)
    for (const g of b.groups) {
      const q = g.items[0];
      check(
        input.part === 5 &&
          g.part === 5 &&
          q.intent &&
          q.translation &&
          q.completed === q.stem.replace("{{gap}}", q.choices[q.key]),
        "Part 5 v2 の完成文・訳・狙いが不正",
      );
    }
  indexBooks([b]);
  return b;
}
export function indexBooks(books: Book[]) {
  const map = new Map<string, Question>(),
    texts: string[] = [],
    groups: string[] = [];
  unique(
    books.map((b) => b.id),
    "教材ID",
  );
  for (const b of books) {
    const feedback = new Map(b.feedback.map((f) => [f.id, f]));
    check(feedback.size === b.feedback.length, "解説ID重複");
    for (const g of b.groups) {
      groups.push(g.id);
      const docs = g.documents.map((d) => d.text);
      unique(
        g.documents.map((d) => d.id),
        "文書ID",
      );
      const gaps = docs.join(" ").match(/\{\{.*?\}\}/g) ?? [];
      check(
        g.part === 5
          ? !docs.length && g.items.length === 1
          : g.part === 6
            ? docs.length === 1 && g.items.length === 4 && gaps.length === 4
            : docs.length > 0,
        g.id + " 文書・設問数が不正",
      );
      if (g.part === 6)
        unique(
          g.items.map((q) => q.gapId || ""),
          "空所ID",
        );
      if (docs.length) texts.push(norm(docs.join(" ")));
      for (const q of g.items) {
        const f = feedback.get(q.id);
        check(f && !map.has(q.id), q.id + " ID重複または解説なし");
        feedback.delete(q.id);
        if (g.part === 5) {
          check(
            q.stem.split("{{gap}}").length === 2 &&
              q.stem.match(/\{\{.*?\}\}/g)?.length === 1,
            q.id + " 空所が不正",
          );
          texts.push(norm(q.stem));
        }
        if (g.part === 6)
          check(
            q.gapId &&
              gaps.filter((v) => v === "{{" + q.gapId + "}}").length === 1,
            q.id + " 空所不一致",
          );
        if (g.part === 7) check(q.stem.trim(), q.id + " 設問なし");
        unique(
          keys.map((k) => norm(q.choices[k])),
          q.id + " 選択肢",
        );
        check(
          keys.every((k) => !!f.wrong[k] === (q.key !== k)),
          q.id + " 誤答解説が不正",
        );
        for (const { focus } of f.steps) {
          if (typeof focus === "string")
            check(
              [...docs, q.stem].reduce(
                (n, t) =>
                  n +
                  (t.includes(focus)
                    ? t.indexOf(focus) === t.lastIndexOf(focus)
                      ? 1
                      : 2
                    : 0),
                0,
              ) === 1,
              q.id + " 着眼点が一意ではありません",
            );
          else unique(focus, q.id + " 着眼点");
        }
        map.set(q.id, {
          ...q,
          feedback: f,
          group: g,
          book: b.id,
          version: b.version,
        });
      }
    }
    check(!feedback.size, "余分な解説があります");
  }
  unique(groups, "グループID");
  unique(texts, "英文");
  return map;
}
export function update(books: Book[], b: Book) {
  const old = books.find((x) => x.id === b.id);
  const next = [...books.filter((x) => x !== old), b];
  const current = indexBooks(next);
  if (old) {
    check(b.version > old.version, "同一版または旧版です");
    for (const [id, q] of indexBooks([old])) {
      const n = current.get(id);
      check(
        n && n.skillId === q.skillId && n.revision >= q.revision,
        id + " ID・技能・改訂番号を確認してください",
      );
      if (n.compatibleFrom && n.compatibleFrom<=q.revision) {
        const exam=(x: Question)=>JSON.stringify([x.group.part,x.group.id,x.stem,x.gapId,x.choices,x.key,x.group.documents.map(d=>d.text)]);
        check(n.compatibleFrom>=(q.compatibleFrom??q.revision) && exam(n)===exam(q),id+" 設問の変更と互換改訂番号が矛盾します");
      }
      const content = (x: Question) =>
        JSON.stringify({ ...x, version: 0, group: { ...x.group, items: [] } });
      check(
        n.revision > q.revision || content(n) === content(q),
        id + " revision を上げてください",
      );
    }
  }
  return next;
}
export const correct = (a: Attempt) => a.choice === a.answer;
export function median(a: number[]) {
  a.sort((x, y) => x - y);
  return a.length
    ? (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2
    : 0;
}
export function buckets<T>(rows: T[], by: (v: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of rows) {
    const k = by(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(x);
  }
  return m;
}

// A skill selects a passage; an excluded question makes that passage ineligible.
export function readingScope(available: Question[], match: (q: Question) => boolean) {
  return [...buckets(available, (q) => q.group.id).values()]
    .filter((g) => g.length === g[0].group.items.length && g.some(match))
    .flat();
}

// The order is already ranked by cycle(). Keep whole groups, preferring
// earlier groups on a tie. Each bit in suffix[i] is a reachable item count.
export function readingBatch(ordered: Question[], target: number, allowEmpty = false) {
  if (target >= ordered.length) return ordered;
  if (!target) return [];
  if (ordered[target - 1].group.id !== ordered[target].group.id)
    return ordered.slice(0, target);
  const groups = [...buckets(ordered, (q) => q.group.id).values()];
  const suffix: bigint[] = [];
  suffix[groups.length] = 1n;
  const max = groups.reduce((m, g) => Math.max(m, g.length), 0);
  const mask = (1n << BigInt(target + max + 1)) - 1n;
  for (let i = groups.length - 1; i >= 0; i--) {
    const tail = suffix[i + 1];
    suffix[i] = tail | ((tail << BigInt(groups[i].length)) & mask);
  }
  const possible = (i: number, n: number) =>
    n >= 0 && !!(suffix[i] & (1n << BigInt(n)));
  let remaining = target;
  for (let delta = 0; delta <= max; delta++) {
    const lower = target - delta;
    if ((lower > 0 || allowEmpty) && possible(0, lower)) {
      remaining = lower;
      break;
    }
    if (possible(0, target + delta)) {
      remaining = target + delta;
      break;
    }
  }
  const batch: Question[] = [];
  for (let i = 0; i < groups.length && remaining; i++) {
    const group = groups[i];
    if (possible(i + 1, remaining - group.length)) {
      batch.push(...group);
      remaining -= group.length;
    }
  }
  return batch;
}

// Legacy Reading repeats after a full cycle. Only the last cycle needs fitting.
export function readingCount(pool: Question[], target: number) {
  if (!pool.length) return 0;
  const rest = target % pool.length;
  return target - rest + readingBatch(pool, rest, target > rest).length;
}

export function readingTransfer(available: Question[], source: Question, seen: Set<string>) {
  const family = source.familyId ?? source.id;
  const usable = new Set(available.map((q) => q.id));
  return available.find(
    (q) =>
      q.group.part === source.group.part &&
      q.group.id !== source.group.id &&
      q.skillId === source.skillId &&
      q.group.items.every(
        (item) =>
          (item.familyId ?? item.id) !== family &&
          usable.has(item.id) &&
          !seen.has(item.id),
      ),
  );
}

// One cycle visits every eligible item once. Keep document questions together.
export function cycle(
  pool: Question[],
  history: Attempt[],
  strategy: string,
  last = "",
  presented: Iterable<string> = [],
) {
  const seen = new Map(history.map((a) => [a.itemId, a.at]));
  for (const id of presented) if (!seen.has(id)) seen.set(id, 1);
  const risk = new Map(
    [
      ...buckets(
        history.filter((a) => a.mode !== "類題"),
        (a) => a.skillId,
      ),
    ].map(([k, v]) => {
      const recent = v.slice(-20);
      return [
        k,
        (1 + recent.filter((a) => !correct(a)).length) / (recent.length + 2),
      ];
    }),
  );
  const groups = [...buckets(pool, (q) => q.group.id).values()];
  const reserved = new Set<string>();
  for (const list of buckets(
    pool.filter((q) => q.group.part === 5 && !seen.has(q.id)),
    (q) => q.skillId,
  ).values())
    if (list.length > 1) reserved.add(list.at(-1)!.id);
  const rank = groups.map((items) => {
    const q = items[0],
      age = Math.max(...items.map((x) => seen.get(x.id) || 0));
    return {
      items,
      age,
      weak: risk.get(q.skillId) ?? 0.4,
      reserve: Number(reserved.has(q.id)),
      last: Number(items.some((x) => x.id === last)),
      tie: Math.random(),
    };
  });
  const fresh = (a: (typeof rank)[number], b: (typeof rank)[number]) =>
    a.last - b.last ||
    Number(!!a.age) - Number(!!b.age) ||
    a.reserve - b.reserve ||
    a.age - b.age ||
    a.tie - b.tie;
  const normal = [...rank].sort(fresh),
    weak = [...rank].sort(
      (a, b) => a.last - b.last || b.weak - a.weak || fresh(a, b),
    );
  const used = new Set(),
    out: Question[] = [];
  const families = new Set<string>(),
    totalFamilies = new Set(
      pool.filter((q) => q.group.part === 5).map((q) => q.familyId ?? q.id),
    ).size;
  let wi = 0,
    ni = 0;
  while (used.size < rank.length) {
    const boost =
      strategy === "弱点優先"
        ? used.size % 3 !== 2
        : strategy === "混合" && used.size % 3 === 2;
    const order = boost ? weak : normal;
    while (used.has(weak[wi])) wi++;
    while (used.has(normal[ni])) ni++;
    const r = order[boost ? wi : ni];
    const q = r.items[0];
    const pick =
      q.group.part === 5 &&
      families.has(q.familyId ?? q.id) &&
      families.size < totalFamilies
        ? (order.find(
            (x) =>
              !used.has(x) &&
              x.items[0].group.part === 5 &&
              x.last === r.last &&
              x.age === r.age &&
              x.reserve === r.reserve &&
              (!boost || x.weak === r.weak) &&
              !families.has(x.items[0].familyId ?? x.items[0].id),
          ) ?? r)
        : r;
    used.add(pick);
    if (pick.items[0].group.part === 5)
      families.add(pick.items[0].familyId ?? pick.items[0].id);
    out.push(...pick.items);
  }
  return out;
}
