import { type Book, type Attempt, parseBook, indexBooks, update, check } from "./core";

export function catalog() {
  const files = import.meta.glob("./materials/*.json", { eager: true, import: "default" });
  const books = Object.values(files).map((raw) => parseBook(raw));
  check(new Set(books.map(b => b.id)).size === books.length, "教材IDが重複しています");
  indexBooks(books);
  return books;
}

export function mergeBooks(local: Book[], incoming: Book[], history: Attempt[], busy: boolean) {
  let merged = local;
  for (const book of incoming) {
    const old = merged.find(b => b.id === book.id);
    // Never replace questions underneath a saved session.
    if (old && (old.version >= book.version || busy)) continue;
    merged = update(merged, book);
  }
  if (merged !== local) {
    const index = indexBooks(merged);
    for (const a of history) {
      const q = index.get(a.itemId);
      if (q) check(q.book === a.book && q.skillId === a.skillId &&
        q.revision >= a.revision && (q.revision !== a.revision || q.key === a.answer),
        "履歴と問題の版が一致しません " + a.itemId);
    }
  }
  return merged;
}
