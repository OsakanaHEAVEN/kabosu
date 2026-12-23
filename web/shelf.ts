import { motionOff } from "./motion";
import { correct, type Attempt, type Question } from "./core";

const pos = [
  "動詞を修飾する副詞",
  "形容詞を修飾する副詞",
  "副詞を修飾する副詞",
  "名詞を修飾する形容詞",
  "名詞句の中心",
  "主語を説明する補語",
  "目的語を説明する補語",
  "分詞と名詞の関係",
  "前置詞の後の名詞",
  "複合名詞",
  "修飾語の組み合わせ",
];
const types: Record<string, string> = {
  VER: "動詞",
  REF: "代名詞",
  CON: "接続詞",
  PRE: "前置詞・限定詞",
  LEX: "語彙",
};
const labels: Record<string, string> = {
  "REF-02": "指示対象と数の一致",
  "LEX-03": "形容詞と名詞の相性",
  "REF-01": "人称代名詞の格",
  "VER-01": "主語の中心と動詞の一致",
  "PRE-06": "前置詞toと不定詞",
  "PRE-05": "限定詞と部分集合",
  "VER-03": "能動と受動・目的語の有無",
  "LEX-04": "副詞の意味と程度",
  "LEX-02": "名詞と文脈の整合",
  "CON-02": "因果と譲歩",
  "VER-04": "述語と準動詞の区別",
  "VER-05": "動名詞と不定詞の選択",
  "REF-03": "不定代名詞と範囲",
  "LEX-01": "動詞と目的語の自然な組合せ",
  "PRE-04": "数量と可算性",
  "CON-05": "相関接続詞と並列",
  "CON-01": "後続が句か節か",
  "PRE-03": "動詞・形容詞と前置詞",
  "VER-08": "使役・知覚・目的語と補語",
  "LEX-07": "近義語の目的語・使用場面の差",
  "VER-02": "時間表現と時制",
  "P6G-01": "文書内の時制基準",
  "P6S-01": "指示語を回収する一文",
  "P6C-01": "指示語の参照先",
  "P6V-01": "文書の目的から動詞を選ぶ",
  "P6V-06": "定型句と語調",
  "P6C-06": "筆者と読み手の関係",
  "P6S-02": "理由と結果をつなぐ一文",
  "P6G-06": "前置詞と語法",
  "P6C-04": "時系列と手順",
  "P6G-04": "能動と受動",
  "P6S-05": "具体例を導入する一文",
};
export function skillName(id: string) {
  return /^POS-\d+$/.test(id)
    ? pos[Number(id.slice(4)) - 1] || id
    : (labels[id] ?? id);
}
export function volume(q: Question) {
  if (q.group.part !== 5) return q.group.part === 6 ? "長文穴埋め" : "読解";
  if (/^POS-\d+$/.test(q.skillId)) {
    const n = Number(q.skillId.slice(4));
    if ([1, 2, 3, 11].includes(n)) return "副詞";
    if ([5, 9, 10].includes(n)) return "名詞";
    if ([4, 8].includes(n)) return "形容詞・分詞";
    if ([6, 7].includes(n)) return "補語";
  }
  return types[q.skillId.split("-")[0]] ?? "文法・語彙";
}
export function status(x?: Attempt) {
  return !x ? "empty" : !x.choice ? "held" : correct(x) ? "won" : "missed";
}
const previous=new Map<string, ReturnType<typeof status>>()
export function drawShelf(
  target: HTMLElement,
  groups: Question[][],
  latest: Map<string, Attempt>,
  pool: Question[],
) {
  const reduced = motionOff();
  if (!reduced) {
    const colors = {
      empty: "#424242",
      won: "var(--green)",
      missed: "var(--yellow)",
      held: "#b0b0b0",
    };
    target.querySelectorAll<HTMLElement>(".matrix i").forEach((cell, i) => {
      const prior = previous.get(pool[i].id);
      if (!prior || cell.classList.contains(prior)) return;
      cell.style.setProperty("--prior", colors[prior]);
      cell.style.animationDelay =
        (240 * i) / Math.max(1, pool.length - 1) + "ms";
      cell.classList.add("changed");
    });
  }
  for(const q of groups.flat())previous.set(q.id,status(latest.get(q.id)))
}
