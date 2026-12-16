# 動作確認（開発用）

工房を一時フォルダのデータで別ポート（8791・8792）に起動し、Edge を画面なしで動かして確かめます。利用者の `data/projects.sqlite3` には書き込みません。モデル有りの確認では、`data` のモデルフォルダを一時フォルダへジャンクションでつなぎ、終わったらリンクだけを外します。

```powershell
$env:SPRITE_PYTHON = "$env:LOCALAPPDATA\DotSpriteWorkshop\venv-v1\Scripts\python.exe"
$env:PLAYWRIGHT_CORE = "<playwright-core のフォルダ>"
node qa\workshop-check.cjs            # モデル無しの確認
node qa\workshop-check.cjs --models   # モデル有りの生成と英訳の手直しも確認
```

確かめること

| 区分 | 内容 |
| --- | --- |
| モデル無し | `/capabilities` が3つとも未導入を返す。生成は422で Diagnose.cmd の案内を返す。画面ではモデルを選べず、案内が出る |
| サーバー | `/health`、`HEAD /`、`/favicon.ico`、日本語の英訳を400で断る |
| 画像から作る・一部を動かす・シート一括変換 | モデル無しでも動く |
| 同梱 Studio | 背景色の見本に色が付く。使い方ページのスタイルと動画の読み込みが CSP で止まらない |
| モデル有り（`--models`） | 英語の入力は英訳欄を出さない。日本語は英訳欄を出し、直した英訳で作り直せる。履歴に「英訳を手直し」と残り、開き直すと直した英訳が戻る |

撮影と結果は `qa/out/`（git 管理外）に出ます。結果は `qa/out/result.json` の `result` が `pass` になれば合格です。
