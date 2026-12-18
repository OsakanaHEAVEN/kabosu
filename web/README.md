# kabosu PC　Part 5 動作試作

WindowsのEdgeまたはChromeで index.html を開く。GitHubでは Download raw file で保存してから開く。HTML一枚でオフライン実行可能。安定した保存先を使うならリポジトリ直下から次を実行し http://localhost:5173/ を開く。

```powershell
py -m http.server 5173 --bind 127.0.0.1 --directory web
```

- 通常は数字1〜4で確定、Spaceで保留、Fで印、Escで停止。実戦では下の番号で回答を修正してから採点する。
- 結果の各行から選んだ誤答の説明を確認し、Spaceで着眼点、完成文、次に使う判断へ進む。未見の同技能が残る場合は「別の1問」が使える。
- 進捗は試作用localStorage。通常と実戦の完了セットが履歴に入る。途中更新時は停止画面から戻る。ホームでのJSON書き出しは完了履歴と除外リストのみ。移動・ブラウザ変更前にバックアップする。復元は上書き。
- 本人決定により作問はHydrogen、解説はAstra。冒頭4問は docs/pc/competition/EXPLANATION.md と本人提供のAstra回答を使った編集版。後半12問は開発用。正式収録0問。初回10問で4技能それぞれ未見の類題が残る。2回目以降は未見優先で既出も混ぜる。
- この段階では素のJavaScriptと固定教材を使用。正式版の版管理された教材取込、IndexedDB移行、速度分析、可変セット長、Part 6・7、デザインは未実装。次は docs/pc/README.md のM1に沿って実装する。旧担当案より本書の決定を優先。Android版には触れない。

## 開発用の確認

PythonとPlaywrightがある環境で以下を実行する。CHROME_PATH にChromium実行ファイルを指定する場合はブラウザのインストールを省略できる。

```powershell
py -m playwright install chromium
py web/smoke.py
```
