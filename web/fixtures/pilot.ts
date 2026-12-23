// Drafts for local testing and blind review only. Never bundle as approved content.
const reading = [
  [
    "VER-01",
    "The list of replacement parts {{gap}} on the counter.",
    "are|is|have|were",
    "B",
    "交換部品の一覧はカウンターにあります。",
    "The list",
    "主語の中心は単数の list",
    "複数主語用|正解|所有の目的語がない|過去の複数形",
  ],
  [
    "VER-02",
    "The courier {{gap}} our samples yesterday.",
    "delivers|will deliver|delivered|has delivered",
    "C",
    "昨日、配送業者がサンプルを届けました。",
    "yesterday",
    "完結した過去の動作",
    "習慣の現在形|未来形|正解|現在完了と過去の一点は併用しない",
  ],
  [
    "VER-03",
    "Each receipt must {{gap}} by the cashier.",
    "be signed|sign|signing|be signing",
    "A",
    "領収書にはレジ担当者の署名が必要です。",
    "by the cashier",
    "領収書は署名される側",
    "正解|能動形|助動詞の直後には原形が必要|能動進行形",
  ],
  [
    "VER-04",
    "We hope {{gap}} a second branch next year.",
    "open|opening|opened|to open",
    "D",
    "来年は2店舗目を開きたいと思っています。",
    "hope",
    "希望する行為は hope の後の不定詞で表す",
    "原形だけは不可|動名詞は不可|過去形は不可|正解",
  ],
  [
    "VER-05",
    "Please avoid {{gap}} the printer during the update.",
    "use|using|to use|used",
    "B",
    "更新中のプリンターの使用は避けてください。",
    "avoid",
    "avoid は動名詞を目的語に取る",
    "原形は不可|正解|不定詞は不可|過去形は不可",
  ],
  [
    "VER-08",
    "The new lights make the lobby {{gap}} brighter.",
    "looks|looking|look|to look",
    "C",
    "新しい照明でロビーがより明るく見えます。",
    "make",
    "使役の make の目的語に続く動詞は原形",
    "三人称単数形は不可|進行形にしない|正解|能動の使役では to は不要",
  ],
  [
    "PRE-06",
    "We look forward to {{gap}} you in June.",
    "meeting|meet|met|meets",
    "A",
    "6月にお会いできることを楽しみにしています。",
    "look forward to",
    "この to は前置詞なので動名詞を使う",
    "正解|原形は不可|過去形は不可|三人称単数形は不可",
  ],
  [
    "REF-01",
    "The coordinator sent {{gap}} a revised schedule.",
    "we|our|ours|us",
    "D",
    "担当者は私たちに改訂した予定表を送りました。",
    "sent",
    "受け手を示す間接目的語には目的格が必要",
    "主格|所有格|所有代名詞|正解",
  ],
  [
    "CON-05",
    "The plan includes both meals {{gap}} transportation.",
    "or|and|nor|but",
    "B",
    "プランには食事と交通手段の両方が含まれます。",
    "both",
    "both と and で二つの名詞を並べる",
    "either と対応|正解|neither と対応|対比は不要",
  ],
  [
    "PRE-04",
    "Please attach {{gap}} copy of your invoice.",
    "an|many|a|several",
    "C",
    "請求書のコピーを1部添付してください。",
    "copy",
    "子音で始まる単数可算名詞の不定冠詞",
    "母音の前で使う|複数形が必要|正解|複数形が必要",
  ],
];
const answers = ["A", "B", "C", "D"];
export function pilot(part: 2 | 5, src = "") {
  const audio = part === 2,
    rows = audio ? listening : reading;
  const groups = rows.map(([skillId, stem, options, key, translation], i) => {
    const choices = Object.fromEntries(
      options.split("|").map((v, j) => [answers[j], v]),
    );
    const id = "pilot-" + part + "-" + i;
    const common = {
      id,
      skillId,
      stem,
      choices,
      key,
      revision: 1,
      level: "basic",
      familyId: id,
      intent: rows[i][6],
    };
    const item = audio
      ? {
          ...common,
          translation: Object.fromEntries(
            translation.split("|").map((v, j) => [["Q", "A", "B", "C"][j], v]),
          ),
          audio: {
            id,
            src,
            version: 1,
            Q: [0, 100],
            A: [100, 300],
            B: [300, 600],
            C: [600, 995],
          },
        }
      : {
          ...common,
          translation,
          completed: stem.replace("{{gap}}", choices[key]),
        };
    return { id, part, documents: [], items: [item] };
  });
  return {
    schemaVersion: 2,
    id: "pilot-" + part,
    part,
    status: "development",
    version: 1,
    groups,
    feedback: groups.map(({ id }, i) => {
      const [, , , key, , focus, summary, reasons] = rows[i];
      return {
        id,
        summary,
        steps: [
          { focus, why: focus + " に注目します。" },
          { focus, why: summary + "。" },
        ],
        transfer: "別の場面でも「" + summary + "」を確認しましょう。",
        wrong: Object.fromEntries(
          reasons
            .split("|")
            .map((v, j) => [answers[j], v])
            .filter(([k]) => k !== key),
        ),
      };
    }),
  };
}
const listening = [
  [
    "when",
    "When will the chairs arrive?",
    "At noon.|Near the door.|Six chairs.",
    "A",
    "椅子はいつ届きますか。|正午です。|ドアの近くです。|6脚です。",
    "When",
    "到着時刻を選ぶ",
    "正解|場所|数量",
  ],
  [
    "request",
    "Could you print this form?",
    "In April.|Sure, how many copies?|The fourth floor.",
    "B",
    "この用紙を印刷できますか。|4月です。|はい、何部ですか。|4階です。",
    "print",
    "部数の確認で依頼を引き受ける",
    "時期|正解|階数",
  ],
  [
    "where",
    "Where is the visitor parking lot?",
    "At five.|A visitor badge.|Behind the library.",
    "C",
    "来客用駐車場はどこですか。|5時です。|入館証です。|図書館の裏です。",
    "Where",
    "場所を聞き取る",
    "時刻|物品|正解",
  ],
  [
    "who",
    "Who is leading the workshop?",
    "Our sales director.|About an hour.|Last week.",
    "A",
    "研修の進行役は誰ですか。|営業部長です。|約1時間です。|先週です。",
    "Who",
    "担当者を答える",
    "正解|長さ|時期",
  ],
  [
    "choice",
    "Would you prefer tea or coffee?",
    "At the cafe.|Twice a day.|Tea, please.",
    "C",
    "紅茶とコーヒーのどちらがいいですか。|喫茶店で。|1日2回です。|紅茶をください。",
    "or",
    "選択肢から希望を伝える",
    "場所|頻度|正解",
  ],
  [
    "how",
    "How often do you update the website?",
    "The website address.|Once a week.|A new computer.",
    "B",
    "サイトの更新頻度はどのくらいですか。|サイトのアドレスです。|週1回です。|新しいパソコンです。",
    "How often",
    "更新頻度を答える",
    "アドレス|正解|機材",
  ],
  [
    "why",
    "Why is the elevator closed?",
    "It's being repaired.|On the fifth floor.|Two tickets.",
    "A",
    "なぜエレベーターは使えないのですか。|修理中です。|5階です。|券2枚です。",
    "Why",
    "停止の理由を答える",
    "正解|階数|数量",
  ],
  [
    "offer",
    "Shall I carry that box for you?",
    "On Monday.|A cardboard box.|Thanks, that would help.",
    "C",
    "その箱を運びましょうか。|月曜です。|段ボール箱です。|ありがとう、助かります。",
    "Shall I",
    "申し出を受ける",
    "曜日|材質|正解",
  ],
  [
    "count",
    "How many guests have registered?",
    "At reception.|Thirty so far.|In September.",
    "B",
    "何人の来客が登録しましたか。|受付です。|今のところ30人です。|9月です。",
    "How many",
    "人数を答える",
    "場所|正解|月",
  ],
  [
    "indirect",
    "Has the train left yet?",
    "It's still at the platform.|A return ticket.|By bus.",
    "A",
    "列車はもう発車しましたか。|まだホームにいます。|往復切符です。|バスで。",
    "yet",
    "現在の位置から未出発と判断する",
    "正解|切符の種類|交通手段",
  ],
];
