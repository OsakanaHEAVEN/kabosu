import { check } from "../core";
import type { Records, audioBook } from "../study";
import type { Pack } from "./pack";

type VoiceBook = Awaited<ReturnType<typeof audioBook>>;
type Row = Records["shown"][number] | Records["practice"][number];
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Only signed-off pairs in the private pack are candidates. Never infer a
// match from an item number, a shared key or a similar-sounding recording.
export function audioIdentity(pack: Pack, books: VoiceBook[]) {
  const current = pack.id + ".p2";
  const questions = new Map(
    pack.groups
      .filter((g) => g.part === 2)
      .map((g) => [g.items[0].id, g.items[0]]),
  );
  const aliases = new Map((pack.aliases ?? []).map((a) => [a.id, a]));
  const archived = new Set<string>();
  for (const book of books) {
    if (book.id === current) continue;
    const pairs = [...aliases.values()].filter((a) => a.book === book.id);
    if (!pairs.length) continue;
    check(
      book.groups.length === pairs.length,
      "旧音声教材の設問数が一致しません",
    );
    for (const {
      items: [q],
    } of book.groups) {
      const a = aliases.get(q.id),
        target = a && questions.get(a.target);
      check(
        a &&
          a.book === book.id &&
          target &&
          q.key === target.key &&
          normalize(q.stem) === normalize(target.stem) &&
          (["A", "B", "C"] as const).every((k) =>
            [target.choices[k]!, ...(a.variants?.[k] ?? [])].some(
              (s) => normalize(q.choices[k]) === normalize(s),
            ),
          ),
        q.id + " 旧原稿または正答が一致しないため統合を中止しました",
      );
    }
    archived.add(book.id);
  }
  function project<T extends Row>(row: T): T {
    const raw = row.source ?? row;
    const a = aliases.get(raw.id);
    const target =
      raw.book === current
        ? questions.get(raw.id)
        : a && raw.book === a.book
          ? questions.get(a.target)
          : undefined;
    if (!target) {
      check(
        !a &&
          !questions.has(raw.id) &&
          (!row.source ||
            (row.source.book === row.book && row.source.id === row.id)),
        raw.id + " 履歴の教材IDが一致しません",
      );
      return row;
    }
    if (raw.book === current && raw.revision !== undefined) {
      check(
        raw.revision <= target.revision,
        raw.id + " 新しい版の教材が必要です",
      );
      if (raw.revision < (target.compatibleFrom ?? target.revision)) return row;
    }
    if ("answer" in row)
      check(
        row.answer === target.key && row.choice !== "D",
        raw.id + " 旧履歴の正答・選択肢が不一致です",
      );
    check(
      !row.source || (row.id === target.id && row.book === current),
      "移行履歴の参照先が異なります",
    );
    if (!row.source && raw.book === current && raw.revision === target.revision)
      return row;
    const source = row.source ?? {
      id: row.id,
      book: row.book!,
      revision: row.revision,
      ...("answer" in row ? { version: row.version, first: row.first } : {}),
    };
    return {
      ...row,
      source,
      book: current,
      id: target.id,
      revision: target.revision,
      ...("answer" in row
        ? { version: target.revision, first: source.first ?? row.first }
        : {}),
    };
  }
  const convert = (input: Records): Records => ({
    shown: input.shown.map(project),
    audio: input.audio.map(project),
    practice: input.practice.map(project),
  });
  return { visible: books.filter((b) => !archived.has(b.id)), convert };
}
