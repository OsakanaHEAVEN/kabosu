# kabosu PC　解説比較 01 ｜ 共通依頼

あなたはTOEIC Part 5の日本語解説を作る編集者です。下記4問を順番どおり処理してください。対象は連続演習の後、間違えた問題だけを短時間で見直す高専生です。最終目標は、次の初見問題で本人が自分から見る場所を決め、速く正確に解けることです。

## 仕様

- 最初に全選択肢を代入し、正解を検証する。別解や不自然さが疑われる場合は無理に説明せず {"id":"該当ID","holdReason":"具体的な理由"} を返す。
- 通常の出力は {"id":"該当ID","summary":"正解の根拠を一行","steps":[{"focus":"原文の一部","why":"見る理由とそこでわかること"}],"wrong":{"誤答記号":"今回使えない理由"},"transfer":"別の英文で使える条件付きの判断方法"}。
- summaryは結果画面で一目で読める日本語で約45字以内。stepsは別画面で一段ずつ表示する。最初の一段は正解を明かさず着眼点を示す。2〜4段で、最小限の範囲から必要に応じて視野を広げる。専門用語だけで説明を終えない。whyは各約65字以内。
- focusはstem内に1回だけ現れる連続した原文を正確に抜き出す。空所を含むなら {{gap}} を維持。選択肢に注目させる段では記号の配列も可。省略記号、補完、翻訳、Markdown装飾は不可。
- wrongは正解を除く3記号すべてを個別に書く。本人には選んだ1件しか見えない。各約75字以内。どこで構文・意味が合わないかを具体的に示す。役立つ場合は短い自然な対比例を入れる。本人の思考を決めつけない。
- transferは約60字以内。単語を置き換えた初見文で最初に何を確かめるかを述べる。語尾や隣の単語だけに頼る万能則を作らない。文字数は目安であり、必須の条件は省かない。
- モデル名や自己評価は書かない。ファイル変更・外部検索・他の解説の参照は行わない。返答は4件のJSON配列のみ。問題文・選択肢の再掲は不要。

## 入力

```json
[
  {
    "id": "E01",
    "stem": "Maintenance staff {{gap}} inspect the backup generators for signs of wear.",
    "choices": {
      "A": "regularity",
      "B": "regular",
      "C": "regularly",
      "D": "regulate"
    },
    "key": "C"
  },
  {
    "id": "E02",
    "stem": "This month's internal newsletter features a surprisingly {{gap}} overview of our overseas operations.",
    "choices": {
      "A": "information",
      "B": "informative",
      "C": "informatively",
      "D": "inform"
    },
    "key": "B"
  },
  {
    "id": "E03",
    "stem": "The newly installed acoustic panels will make the main conference hall {{gap}} for large-scale presentations.",
    "choices": {
      "A": "suit",
      "B": "suitable",
      "C": "suitably",
      "D": "suitability"
    },
    "key": "B"
  },
  {
    "id": "E04",
    "stem": "Any electronic device {{gap}} by an unauthorized technician is excluded from the standard warranty.",
    "choices": {
      "A": "altered",
      "B": "alters",
      "C": "alter",
      "D": "altering"
    },
    "key": "A"
  }
]
```
