# 教材JSON v1

Hydrogen は問題、Muse または ChatGPT は査読、Astra は解説を担当。AIへの依頼やAPI通信はアプリ外で行います。制作途中の JSONL をそのまま読み込まず、編集担当が匿名IDを固定の問題IDに戻し、次の UTF-8 JSON にまとめます。問題と解説は別配列で、対応は並び順に依存しません。

## ファイル構造

[開発用の全項目例](fixtures/demo.json) は開発専用です。承認済みに書き換えて使わないでください。以下は型表記です。実行時の判定は [core.ts](core.ts) の parseBook、indexBooks、update を参照してください。

```ts
type Key = "A" | "B" | "C" | "D"
type Book = {
  id: string
  version: number
  status: "development" | "unreviewed" | "reviewed" | "approved"
  approval?: {
    version: number
    editor: string
    reviewer: "Muse" | "ChatGPT"
    unique: true
    sourcesChecked: true
    proofread: true
  }
  groups: {
    id: string
    part: 5 | 6 | 7
    documents: {id: string, text: string}[]
    items: {
      id: string
      revision: number
      skillId: string
      familyId: string
      level: string
      stem: string
      gapId?: string
      choices: Record<Key,string>
      key: Key
    }[]
  }[]
  feedback: {
    id: string
    summary: string
    steps: {focus: string | Key[], why: string}[]
    wrong: Partial<Record<Key,string>>
    transfer: string
  }[]
}
```

- 各IDは英数字とピリオド、ハイフン、アンダースコアを使用。教材ID、グループID、問題IDはそれぞれ全教材で一意。文書IDはグループ内で一意。version と revision は1以上の整数。技能の粒度は別の初見英文で同じ判断手順を再利用できる単位にします。level は比較用に表記を統一してください。
- Part 5 は1グループ1問、documents は空配列。stem に {{gap}} を1回。Part 6 は1文書4問、本文中の {{q1}} ～ {{q4}} を各1回とし、gapId には括弧なしで q1 などを指定。stem は空文字でも可。Part 7 は1文書以上、各設問に空でない stem を入れます。
- A〜D の四択を維持し、key は1記号。正規化した選択肢の重複は不可。原文の NFKC、大小文字、空白、空所表記の差を吸収して同一英文や同一文書群を検出します。実質的な言い換え、英文の自然さ、別解、既存教材との類似は 査読者と編集担当が別途確認します。
- Astra の出力は EXPLANATION.md の JSON 配列を feedback に使用。id は問題ID。summary は根拠を約45字で、steps は2〜4段。focus は stem とそのグループの本文を通じて1回だけ現れる原文抜粋、または重複のない選択肢記号の配列です。空所の括弧は維持。複数箇所は段を分けて順番に参照します。why は約65字。wrong は正解を除くちょうど3記号に各約75字、transfer は別の英文でも適用できる条件を約60字で。文字数は目安です。holdReason 付きは保留し、収録しません。
- unreviewed は未査読、reviewed は査読済み。どちらも配信対象外です。査読で成立する選択肢が正解1件に一致し、重複と原典の照合および解説の校正を完了した場合のみ、編集者が approved とし、approval に同じ version、確認者名と確認結果を記録します。承認記録は自己申告で、署名検証機能はありません。制作途中のデータは配信ディレクトリ外で管理します。
- 追加は別教材ID。差し替えは同じ教材IDの全量ファイルで version を上げ、既存問題IDと skillId を維持します。問題・解説・文書の変更時は対象の revision も上げ、再査読・再校正してください。問題IDの削除、旧版への巻き戻しは拒否します。異なる英文を新しい初見問題として扱う場合は新規IDを発行します。

## 事前検査

```powershell
npm.cmd run validate -- C:\materials\part5.json C:\materials\part6.json
```

同時に使用する各教材の最新版を1件ずつ指定。1件でも異常があると非ゼロ終了します。差し替え時の旧版との比較はブラウザ側で実施します。
