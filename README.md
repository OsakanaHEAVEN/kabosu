# kabosu

TOEIC 600点を目指す個人用のAndroid単語学習アプリです。全10章に各100語義を収録し、午前・午後それぞれ100問を既定値にしています。学習データは端末内のRoomに保存し、インターネット権限なしで動作します。Android 8.0（API 26）以上が対象です。

## 通常学習

「はじめる」で全章から復習と未学習の語義を出題します。確認テストや章の解除は不要です。英日・日英では3候補と「どれでもない」から選びます。「わからない」は保留として記録します。中断したときは同じボタンから続きに戻れます。特定の章や保存済みの語義を練習するには学習設定を開きます。

[Android版の出題・記憶モデルと比較実験](docs/android/continuous-study.md) に採用理由、検証条件、既存データの扱いを記載しています。

## ビルドとインストール

JDK 17、Android SDK Platform 35、Android SDK Build-Tools 35.0.0、Platform-Toolsを用意してください。Android Studioでこのディレクトリを開くか、Android SDKの場所を`ANDROID_HOME`または`local.properties`の`sdk.dir`で設定します。Gradle Wrapperは8.11.1を使います。初回のビルドでは依存ライブラリを取得します。

Windows PowerShellで実行します。

```powershell
.\gradlew.bat :engine:test :app:lintDebug :app:assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

納品したデバッグAPKは`../kabosu-debug.apk`にあります。プロジェクトから再生成する場合の出力先は`app/build/outputs/apk/debug/app-debug.apk`です。

ランチャーアイコンには、提供された `kabosu.png` を使用します。アダプティブアイコンの前景を表示範囲に対する比率で配置し、文字と顔を大きく表示します。素材の背景とアダプティブアイコンの背景を同色にし、端末側のマスクで輪郭を整えます。

マイページの外観でシステム連動、ライト、ダークを切り替えられます。Android 13以上のハードウェア描画では、下部ナビゲーションが背後のページをサンプリングしてぼかしと屈折を描画します。英数字はInter、日本語はNoto Sans JPで表示し、数値は等幅です。書体はアプリに同梱し、ライセンス文は `app/src/main/assets/font-licenses/` に収録しています。[Inter](https://github.com/google/fonts/tree/main/ofl/inter)、[Noto Sans JP](https://github.com/google/fonts/tree/main/ofl/notosansjp)

縦長画面のクイズでは、問題カードを中央より上に置き、下部に54dpの操作余白を設けています。既定の英日4択は英単語・問題番号・保存アイコンを表示します。設定でミックスや例文を選ぶと、対象問題の穴埋め文が表示されます。上部のゲージと秒数は、その問題の締切と一時停止に同期します。セットの進捗はカード内の問題番号に表示し、正誤は選択肢に原則550ms表示します。解答後に正解語を発音する場合は再生開始までの時間と音声長に50msを加え、最長1.5秒で自動遷移します。「次へ」で即座に進めます。

間違い・「わからない」・時間切れの語義は、セット終了後に即時復習できます。復習を繰り返す際は直前の復習で未正解だった語義だけを出題します。結果にも未正解の件数を表示し、全件正解すると「復習済み」になります。結果には初回セットの得点と誤答語義が残り、解答時間と本日の累計には復習で実際に解いた問題も反映されます。途中終了や「結果画面へ」の選択後も、未正解の語義は次回の復習候補に残ります。結果画面でも語義に対応する同梱音声を再生できます。

Android端末またはエミュレーターを接続した状態で、Roomと画面遷移の端末テストを実行できます。学習フローの端末テストは、初期状態の検証用インストールを前提とします。

```powershell
.\gradlew.bat :app:connectedDebugAndroidTest
```

選択中の下部タブと学習設定の選択肢、ONのスイッチは、角丸に沿うプリズムの縁で表示します。システムのアニメーションを無効にすると、縁の色は静止します。Xperiaでの更新前後、録画、回帰確認の結果は [プリズムの縁の修正レポート](../kabosu-prism-edge-report.md) に記録しています。

## テスト結果

- JVMテストでは全1,000語義の両方向、正答不在・位置の分布、ランダム回答、日付境界、忘却、旧形式の進捗などを検証します。
- Android LintとAndroid 35エミュレーターでの結果は[全1000語義の反映レポート](../kabosu-vocabulary-1000-report.md)に記録しています。端末テストには全10章の一覧、解答後の即時復習、設定を引き継ぐ次セット、Roomの往復が含まれます。
- 機内モードでデバッグAPKをインストールして学習し、アプリを終了・再起動しても10問の記録が表示されることを確認しました。APKの署名を検証し、マニフェストにインターネット権限が含まれていないことも確認しました。
- 提供アイコンを反映したAPKをUSB接続のXperia（Android 14）にインストールし、起動後に教材画面と100語義の読み込みを確認しました。
- UI刷新後は、Xperiaと同じ1080×2520・450dpiと3ボタンナビゲーションでAndroid 35エミュレーターの端末テスト2件を再実行し、教材、学習データ、学習設定、4択、ランチャーアイコンの表示を確認しました。
- 刷新版をXperiaに上書きインストールし、教材画面の起動と、実機のアプリ一覧で文字の見切れや画像の四角い境界が出ないことを確認しました。

## 仕様と教材

- 初期設計の参照先です。通常学習の変更点は上記の比較実験の文書を参照してください。[App_Design_v3.md](https://github.com/OsakanaHEAVEN/Read_Us/blob/main/Projects/kabosu/Proposals/App_Design_v3.md)
- 教材の語義、確認句、章順は指定コミットの全章収録台帳に従います。[TOEIC_600_All_1000_Senses.md](https://github.com/OsakanaHEAVEN/Read_Us/blob/90c5a3d6e58e37f72969468b82ed17d860b530b4/Projects/kabosu/Deliverables/TOEIC_600_All_1000_Senses.md)
- 要求と操作性の参照資料です。[Requirements_and_Decisions.md](https://github.com/OsakanaHEAVEN/Read_Us/blob/main/Projects/kabosu/Context/Requirements_and_Decisions.md)、[Mikan_Word_Requirements.md](https://github.com/OsakanaHEAVEN/Read_Us/blob/main/Projects/kabosu/Evidence/Mikan_Word_Requirements.md)

教材は`app/src/main/assets/curriculum/toeic_600_all_senses.json`にあります。全10章各100語義を進捗保存用のIDで区別します。

4択とカードは全語義に対応します。用例で意味を区別する語は、英日で確認句を示し、日英では確認句を選びます。例文モードは検証済みの穴埋め90語義を対象にし、ミックスでは使える形式で出題します。確認用のメールと掲示は[語彙・場面読解チェック](../kabosu-toeic-reading-check.html)から開けます。

### 教材の修正記録

承認を得て、同梱コピーの誤答肢と一部の例文・和訳を修正しました。Read_Usの原本と100語義のIDは維持しています。

- 日英の`fee`で、どちらも「料金」と訳せる`charge`を`survey`に変更しました。
- 例文穴埋めでは、たとえば`ship`の文に入る`cancel`や、`mainly`の文に入る`especially`を差し替えました。変更した語義IDの末尾は002、003、008、009、011、012、013、014、015、016、018、022、025、036、037、040、042、044、046、056、060、075、076、079、094、100です。
- 品詞型では`We expected a slight delay...`、`Both parties signed the contractor...`、`Pay is due...`、`Local businesses supported the festival.`が成立する問題を修正しました。変更した語義IDの末尾は047、060、065、068、075です。
- 自動テストは4択の構造、同梱語義の訳語の重複、監査で特定した別解を検出します。語彙を追加する際は、語義・文法・意味を人が照合した教材を同梱してください。

## 境界条件の扱い

- 誤答、保留、時間切れは即時復習に回せます。間隔を置いた復習でも確認します。通常学習の新規導入数は復習負荷に応じて変わります。
- ミックスは検証済みの例文・品詞型がある語義だけをその形式で出題します。候補が足りないときは英日・日英に振り替えます。
- 日付とノルマの時間帯は日本時間です。ノルマはセット開始時点、復習期限は実際に解答した日付を使います。中断したセットの選択肢と回答はRoomに保存し、再開時に二重計上しません。
- 進捗インポートは形式を検証した後、1トランザクションで現在の記録を置き換えます。教材から削除された語義の進捗も保持します。
- リマインダーは日本時間を指定します。Androidの省電力設定により通知が遅れる場合があります。発音は発音記号で表示します。

## 未解決事項

- 台帳にない例文・文全体の和訳・品詞情報は、照合済みの項目から追加します。
- 実機での片手操作や連続200問での使い心地は未評価です。


## 単語の発音

マイページの「単語の発音」で音声・自動再生・音量を設定します。初期値はオン・オン・100%。既存の効果音とは別に保存します。英日とカードは英語の初回表示時、日英・穴埋め・品詞型は解答後に正解の見出しを発音します。品詞型は正解が見出しと一致するときだけ有効です。単語一覧・詳細・結果は手動再生です。

Kokoro-82M v1.0 の am_michael、米語1.0倍、24kHzモノラルのOGG/Vorbisです。開発PCで生成・試聴した承認済みの pronunciation.json と pronunciation/ を app/src/main/assets に一緒に配置します。語義IDから発音IDを解決します。モデルやWAVは同梱しません。更新時は承認済み台帳と検査結果に基づいて tools/approved.json のハッシュを更新してください。アプリのビルドで音声を再生成することはありません。

Python環境に numpy と soundfile を用意し、プロジェクト直下で PowerShell から .\tools\Build-Verified.ps1 を実行するとビルド前とAPK作成後に全件を検査します。個別の検査は python tools/check_audio.py です。端末テストは学習履歴に影響するためテスト用エミュレーターで実施します。
