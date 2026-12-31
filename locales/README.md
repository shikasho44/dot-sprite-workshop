# 翻訳の編集

`ja.json` と `en.json` は UTF-8 の辞書です。キーは `画面.用途` の形で、例は `batch.progress`、`motion.play`、`error.seed` です。見た目の場所や日本語の文そのものをキーにしません。文脈が異なる場合は同じ日本語でもキーを分けます。

- 文全体を1つの値にします。差し込み口は `{count}` のように名前を付け、訳に合わせて順番を変えます。利用者の入力は文字として差し込みます。HTMLは入れません。`web.rights` の `{terms}` には既存のリンクが入ります。
- 数によって変化する文は両言語で `{"one":"…","other":"…"}` にします。同じ文になる場合も両方を用意します。`t('batch.selected', {count: selected})` のように数値を渡します。小数は `WorkshopI18n.decimal`、日時は `WorkshopI18n.date` を使います。ファイル名や識別子は変えません。
- HTMLには日本語の既定文を残して `data-i18n="motion.play"` を付けます。属性は `data-i18n-attr="placeholder:app.example aria-label:app.prompt"` のように空白で区切ります。子要素があるときは直下の文を1つにします。JSではリテラルのキーで `t()` を呼びます。
- HTMLで数を差し込むときは `data-i18n="common.pixels" data-i18n-count="16"` のように指定します。選択肢には表示言語に依存しない `value` を付けます。
- サーバーでは `MessageError('error.detect', size=size)` のように指定します。APIは日本語の `error` を残し、画面は `code` と `vars` から訳します。保存した自動名は `data.title` を使い、名前変更時に取り除きます。
- 見出しやボタンは短くします。文字数が1.6倍になっても折り返せるようにし、320px幅で操作とフォーカス表示を確認します。CSSでは論理プロパティを使います。

## 言語を増やす

1. `en.json` を複製し、BCP 47 の言語タグで保存します。例は `zh-Hans.json`、`ko.json`、`es-419.json` です。`common.native` にはその言語自身の名前を入れます。
2. キーと差し込み口を保って翻訳します。未訳のキーは省略でき、選択言語、英語、日本語の順で探します。
3. 工房は再起動するとファイルを検出します。初回はブラウザの言語設定を使い、その後は画面で選んだ言語を優先します。Web版は `python scripts/build_web.py` で作り直します。日本語はルート、ほかの言語は言語タグのフォルダです。URLの言語を優先し、自動転送しません。
4. `node qa/test_i18n.cjs` で日英のキー、差し込み口、呼び出し、直書き、代替表示を確認します。Windowsのコマンド表示は `console_messages.py` と `setup/messages.ps1` で管理します。

## 用語集

| 日本語 | English |
| --- | --- |
| ドット絵工房 | Dot Sprite Workshop |
| 候補 | candidate |
| 変換見本 | converted sample |
| 似た別案 | variation |
| 元のドットを拾う | recover the original dots |
| 保存の倍率 | save scale |
| 番号 | seed |
| 素材シート | sprite sheet |
| 余白 | padding |
| 配色 | palette |
| コマ | frame |
| 動かす範囲 | area to animate |
