// ドット絵工房の通し確認。工房を一時フォルダのデータで別ポートに起動し、ブラウザで操作して確かめる。
// 利用者の data/projects.sqlite3 には書き込まない。
//
//   node qa/workshop-check.cjs            モデル無しの確認だけ
//   node qa/workshop-check.cjs --models   モデル有りの生成も確認（data にモデルが必要）
//
// 環境変数
//   SPRITE_PYTHON     工房を動かす Python（既定は %LOCALAPPDATA%\DotSpriteWorkshop\venv-v1\Scripts\python.exe）
//   PLAYWRIGHT_CORE   playwright-core のフォルダ（node_modules に無いとき）
//   QA_BROWSER        msedge（既定）/ chrome
//   QA_OUT            撮影と結果の置き場所（既定は qa/out）
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {OUT, MODEL_DIRS, PIXEL_PRESETS, DOT_SPRITES, pngFromPage, pixelSheet, pngSize, zipSummary, savedBytes,
  imageColors, watchConsole, runChecks} = require('./helpers.cjs');

const WITH_MODELS = process.argv.includes('--models');

async function checkWithoutModels(browser, base, report) {
  const page = await browser.newPage({locale: 'ja-JP', viewport: {width: 1280, height: 900}, acceptDownloads: true});
  page.setDefaultTimeout(60000);
  const errors = [];
  watchConsole(page, errors);

  // Server basics: health, HEAD, favicon, capabilities.
  const basics = await page.request.get(base + '/health');
  assert.equal(basics.status(), 200);
  assert.equal((await page.request.head(base + '/')).status(), 200, 'HEAD / が200でない');
  const icon = await page.request.get(base + '/favicon.ico');
  assert.equal(icon.status(), 200);
  assert.match(icon.headers()['content-type'], /svg/);
  const capabilities = await (await page.request.get(base + '/capabilities')).json();
  assert.deepEqual(capabilities.models, {'pixelart-50m': false, 'ubanova-16': false, translation: false});
  const refused = await page.request.post(base + '/generate', {data: {model: 'pixelart-50m', prompt: 'golden key'}});
  assert.equal(refused.status(), 422, 'モデル無しの生成が422にならない');
  assert.match((await refused.json()).error, /Diagnose\.cmd/);
  const badEnglish = await page.request.post(base + '/generate', {data: {model: 'pixelart-50m', prompt: '鍵', english: '金の鍵'}});
  assert.equal(badEnglish.status(), 400, '日本語の英訳を受け付けてしまう');

  // Home: missing models are disabled and explained.
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('#model-notice').hidden === false);
  assert.equal(await page.locator('input[name="model"]:disabled').count(), 3);
  report.no_models_notice = await page.locator('#model-notice').textContent();
  assert.match(report.no_models_notice, /^pixelart-50m・UbaNova-16・日英翻訳のモデルがこのPCに見つかりません。Diagnose\.cmd/);
  assert.equal((await page.locator('#submit').textContent()).trim(), 'モデルを入れると生成できます');
  await page.fill('#prompt', '金色の鍵');
  await page.click('#submit');
  await page.waitForFunction(() => document.querySelector('#status').classList.contains('error'));
  report.no_models_status = await page.locator('#status').textContent();
  assert.match(report.no_models_status, /Diagnose\.cmd/);
  await page.locator('.workspace').screenshot({path: path.join(OUT, '01_no_models.png')});

  // Image to sprite works without models.
  await page.locator('input[name="mode"][value="reference"]').check();
  await page.locator('#reference-image').setInputFiles(await pngFromPage(page, 'key'));
  await page.click('#submit');
  await page.waitForFunction(() => /変換見本1枚/.test(document.querySelector('#status').textContent));

  // Partial motion from that sprite.
  await page.locator('[data-motion]').first().click();
  await page.waitForFunction(() => !document.querySelector('#motion-controls').disabled);
  await page.selectOption('#motion-effect', 'wind');
  await page.click('#motion-auto');
  await page.waitForFunction(() => /10コマ/.test(document.querySelector('#motion-status').textContent));
  await page.click('#motion-close');

  // Finish options: size, color count and a fixed palette.
  const gameboy = ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'];
  await page.selectOption('#finish-size', '48');
  await page.selectOption('#finish-colors', '8');
  await page.selectOption('#finish-palette', 'preset:gameboy');
  assert.equal(await page.locator('#finish-swatches .swatch').count(), 4);
  await page.click('#submit');
  await page.waitForFunction(() => /48 × 48 px/.test(document.querySelector('#status').textContent));
  assert.equal(await page.locator('#results img').first().evaluate(image => image.naturalWidth), 48);
  report.finish_colors = await imageColors(page, '#results img');
  assert.ok(report.finish_colors.length <= 4 && report.finish_colors.every(color => gameboy.includes(color)), '配色の外の色がある');
  await page.locator('#results').screenshot({path: path.join(OUT, '05_finish_48_gameboy.png')});

  // Saving at x4: link, ZIP and one sheet. Studio still gets the original dots.
  await page.selectOption('#save-scale', '4');
  await page.waitForFunction(() => document.querySelector('#results a[download]').href.length > 0 &&
    document.querySelector('#results a[download]').href !== document.querySelector('#results img').src);
  report.scaled_link = await page.locator('#results a[download]').first().evaluate(async link => {
    const image = new Image();
    image.src = link.href;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  assert.deepEqual(report.scaled_link, [192, 192]);
  const zip = await savedBytes(page, () => page.click('#save-zip'));
  report.saved_zip = {name: zip.name, ...zipSummary(zip.bytes)};
  assert.deepEqual([report.saved_zip.count, ...report.saved_zip.firstPng], [1, 192, 192]);
  const sheet = await savedBytes(page, () => page.click('#save-sheet'));
  report.saved_sheet = {name: sheet.name, size: pngSize(sheet.bytes)};
  assert.deepEqual(report.saved_sheet.size, [192, 192]);
  await page.locator('[data-to-studio]').first().click();
  await page.waitForURL(/\/studio\/app\//);
  await page.waitForFunction(() => /コマ入っています/.test(document.querySelector('#dropzone').textContent));
  report.studio_received = (await page.locator('#dropNote').textContent()).trim();
  assert.match(report.studio_received, /^48 × 48 px/);

  // Sheet conversion, 2 x 2.
  await page.goto(base + '/sheet.html');
  await page.locator('#sheet-input').setInputFiles(await pngFromPage(page, 'sheet'));
  await page.fill('#sheet-rows', '2');
  await page.fill('#sheet-cols', '2');
  await page.click('#sheet-convert');
  await page.waitForFunction(() => document.querySelector('#sheet-results').childElementCount === 4);

  // One palette for the whole sheet.
  await page.selectOption('#sheet-palette', 'shared');
  await page.selectOption('#sheet-colors', '4');
  await page.click('#sheet-convert');
  await page.waitForFunction(() => /全体で\d+色/.test(document.querySelector('#sheet-status').textContent) && !document.querySelector('#sheet-save').hidden);
  report.shared_colors = (await imageColors(page, '#sheet-results img')).length;
  assert.ok(report.shared_colors <= 4, `シート全体で${report.shared_colors}色ある`);

  // A fixed palette, and a palette file.
  const pico = PIXEL_PRESETS['pico-8'];
  await page.selectOption('#sheet-palette', 'preset:pico-8');
  assert.equal(await page.locator('#sheet-colors').isDisabled(), true);
  await page.click('#sheet-convert');
  await page.waitForFunction(() => !document.querySelector('#sheet-save').hidden && !document.querySelector('#sheet-convert').disabled);
  const picoUsed = await imageColors(page, '#sheet-results img');
  assert.ok(picoUsed.every(color => pico.includes(color)), 'PICO-8 の外の色がある');
  await page.selectOption('#sheet-palette', 'file');
  await page.locator('#sheet-palette-file').setInputFiles({name: 'three.hex', mimeType: 'text/plain', buffer: Buffer.from('ff0000\n00ff00\n0000ff\n')});
  await page.waitForFunction(() => document.querySelectorAll('#sheet-swatches .swatch').length === 3);

  // Scale and one-sheet saving.
  await page.selectOption('#sheet-palette', 'own');
  await page.selectOption('#sheet-colors', '16');
  await page.click('#sheet-convert');
  await page.waitForFunction(() => !document.querySelector('#sheet-save').hidden && !document.querySelector('#sheet-convert').disabled);
  await page.selectOption('#sheet-scale', '2');
  await page.waitForFunction(() => !document.querySelector('#sheet-scale').disabled);
  const sheetZip = await savedBytes(page, () => page.click('#sheet-download'));
  report.sheet_zip_x2 = {name: sheetZip.name, ...zipSummary(sheetZip.bytes)};
  assert.deepEqual([report.sheet_zip_x2.count, ...report.sheet_zip_x2.firstPng], [4, 64, 64]);
  const onePng = await savedBytes(page, () => page.click('#sheet-sheet'));
  report.sheet_png_x2 = {name: onePng.name, size: pngSize(onePng.bytes)};
  assert.deepEqual(report.sheet_png_x2.size, [128, 128]);
  await page.selectOption('#sheet-scale', '1');
  await page.waitForFunction(() => !document.querySelector('#sheet-scale').disabled);

  // Grid restore: an x4 dot sheet comes back dot for dot; the plain illustration falls back to smooth.
  await page.locator('#sheet-input').setInputFiles(await pixelSheet(page, 4));
  await page.selectOption('#sheet-size', '16');
  await page.selectOption('#sheet-resize', 'grid');
  await page.click('#sheet-convert');
  await page.waitForFunction(() => !document.querySelector('#sheet-save').hidden && !document.querySelector('#sheet-convert').disabled);
  report.grid_status = await page.locator('#sheet-status').textContent();
  assert.match(report.grid_status, /4枚で元のドット（約4\.0px角）/);
  report.grid_wrong_dots = await page.locator('#sheet-results img').evaluateAll(async (images, sprites) => {
    const wrong = [];
    for (const [s, image] of images.entries()) {
      await image.decode();
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const g = c.getContext('2d');
      g.drawImage(image, 0, 0);
      const {data} = g.getImageData(0, 0, 16, 16);
      let count = 0;
      for (let i = 0; i < 64; i++) {
        const p = ((4 + Math.floor(i / 8)) * 16 + 4 + i % 8) * 4;
        const got = data[p + 3] ? '#' + [data[p], data[p + 1], data[p + 2]].map(v => v.toString(16).padStart(2, '0')).join('') : null;
        if (got !== sprites[s][i]) count++;
      }
      wrong.push(count);
    }
    return wrong;
  }, DOT_SPRITES);
  assert.deepEqual(report.grid_wrong_dots, [0, 0, 0, 0], '元のドットに戻らない');
  await page.locator('#sheet-input').setInputFiles(await pngFromPage(page, 'sheet'));
  await page.click('#sheet-convert');
  await page.waitForFunction(() => !document.querySelector('#sheet-save').hidden && !document.querySelector('#sheet-convert').disabled);
  report.grid_fallback = await page.locator('#sheet-warning').textContent();
  assert.match(report.grid_fallback, /格子が見つからなかった/);
  await page.screenshot({path: path.join(OUT, '06_sheet_options.png'), fullPage: true});
  await page.selectOption('#sheet-resize', 'smooth');
  await page.selectOption('#sheet-size', '32');

  // Bundled Studio: inline style swatches, guide styles and video input must not be blocked.
  await page.goto(base + '/studio/app/');
  await page.waitForLoadState('networkidle');
  await page.selectOption('#background', 'key');
  await page.locator('#keyPanel').waitFor({state: 'visible'});
  const swatches = await page.locator('.key-presets i').evaluateAll(items =>
    items.map(item => getComputedStyle(item).backgroundColor));
  report.studio_swatches = swatches;
  assert.ok(swatches.length >= 4 && swatches.every(color => color !== 'rgba(0, 0, 0, 0)'), '色見本に色が無い');
  await page.locator('#keyPanel').screenshot({path: path.join(OUT, '02_studio_key_presets.png')});
  report.studio_video = await page.evaluate(async () => {
    if (!window.MediaRecorder) return 'skipped: MediaRecorder unavailable';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(12), {mimeType: 'video/webm'});
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    for (let i = 0; i < 18; i++) {
      g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#c0392b'; g.fillRect(8 + i * 2, 24, 16, 16);
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    recorder.stop();
    await stopped;
    const file = new File(chunks, 'qa-move.webm', {type: 'video/webm'});
    const input = document.querySelector('#files');
    const selection = new DataTransfer();
    selection.items.add(file);
    input.files = selection.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
    return 'sent';
  });
  if (report.studio_video === 'sent') {
    // Studio reports the loaded frames in the drop zone note, or an error there.
    await page.waitForFunction(() => /コマ入っています|読めませんでした|読み込めません/.test(document.querySelector('#dropzone').textContent), null, {timeout: 60000});
    report.studio_video = (await page.locator('#dropNote').textContent()).trim() || (await page.locator('#dropTitle').textContent()).trim();
    assert.doesNotMatch(report.studio_video, /読めませんでした|読み込めません/);
  }
  await page.goto(base + '/studio/app/guide.html');
  await page.waitForLoadState('networkidle');

  report.console_errors_without_models = errors;
  assert.deepEqual(errors.filter(text => !/the server responded with a status of 422/.test(text)), [],
    'コンソールにエラーがある');
  await page.close();
}

async function checkWithModels(browser, base, report) {
  const page = await browser.newPage({locale: 'ja-JP', viewport: {width: 1280, height: 900}, acceptDownloads: true});
  page.setDefaultTimeout(240000);
  const errors = [];
  watchConsole(page, errors);
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('#model-notice').hidden);
  assert.equal(await page.locator('input[name="model"]:disabled').count(), 0);

  // English input goes straight to the model; no translation editor.
  await page.fill('#prompt', 'golden key');
  let started = Date.now();
  await page.click('#submit');
  await page.waitForFunction(() => /pixelart-50m · 32/.test(document.querySelector('#status').textContent));
  report.english_ms = Date.now() - started;
  assert.equal(await page.locator('#results img').count(), 4);
  assert.equal(await page.locator('#translation').isHidden(), true);
  // Four candidates saved at x2: a ZIP of four and one 4 x 1 sheet.
  await page.selectOption('#save-scale', '2');
  const candidates = await savedBytes(page, () => page.click('#save-zip'));
  report.candidates_zip_x2 = {name: candidates.name, ...zipSummary(candidates.bytes)};
  assert.deepEqual([report.candidates_zip_x2.count, ...report.candidates_zip_x2.firstPng], [4, 64, 64]);
  const candidateSheet = await savedBytes(page, () => page.click('#save-sheet'));
  report.candidates_sheet_x2 = {name: candidateSheet.name, size: pngSize(candidateSheet.bytes)};
  assert.deepEqual(report.candidates_sheet_x2.size, [256, 64]);
  await page.selectOption('#save-scale', '1');

  // Japanese input shows the translation, which the user can correct and regenerate.
  await page.locator('input[name="model"][value="ubanova-16"]').check();
  await page.fill('#prompt', '金色の鍵');
  started = Date.now();
  await page.click('#submit');
  await page.waitForFunction(() => !document.querySelector('#translation').hidden);
  report.japanese_ms = Date.now() - started;
  report.translation = await page.inputValue('#translation-text');
  await page.locator('.results').screenshot({path: path.join(OUT, '03_translation_shown.png')});

  await page.fill('#translation-text', '銀の鍵');
  await page.click('#translation-retry');
  report.japanese_in_editor_blocked = await page.locator('#translation-text').evaluate(input => !input.validity.valid);
  assert.ok(report.japanese_in_editor_blocked, '日本語の英訳が通ってしまう');

  await page.fill('#translation-text', 'silver key with a blue gem');
  started = Date.now();
  await page.click('#translation-retry');
  await page.waitForFunction(() => /英訳を手直し/.test(document.querySelector('#status').textContent));
  report.retry_ms = Date.now() - started;
  assert.equal(await page.inputValue('#translation-text'), 'silver key with a blue gem');
  assert.equal(await page.inputValue('#prompt'), '金色の鍵');
  await page.locator('#projects details summary').click();
  await page.waitForFunction(() => document.querySelector('#project-history li'));
  report.latest_history = (await page.locator('#project-history li strong').first().textContent()).trim();
  assert.match(report.latest_history, /英訳を手直し/);
  await page.locator('.desk').screenshot({path: path.join(OUT, '04_translation_retry.png')});

  // Reopen the saved entry: the corrected translation comes back.
  await page.locator('#project-history li').nth(1).getByRole('button', {name: '候補を開き直す'}).click();
  await page.waitForFunction(() => !document.querySelector('#translation').hidden);
  report.reopened_translation = await page.inputValue('#translation-text');

  report.console_errors_with_models = errors;
  assert.deepEqual(errors, [], 'コンソールにエラーがある');
  await page.close();
}

// Text models installed, translation missing: English still works, Japanese is explained.
async function checkWithoutTranslation(browser, base, report) {
  const page = await browser.newPage({locale: 'ja-JP', viewport: {width: 1280, height: 900}});
  page.setDefaultTimeout(60000);
  const capabilities = await (await page.request.get(base + '/capabilities')).json();
  assert.deepEqual(capabilities.models, {'pixelart-50m': true, 'ubanova-16': true, translation: false});
  // Outside the built-in game words, so only the translation model could handle it.
  const phrase = '雲の上で眠る不思議なたぬき';
  const refused = await page.request.post(base + '/generate', {data: {model: 'ubanova-16', prompt: phrase}});
  assert.equal(refused.status(), 422);
  assert.match((await refused.json()).error, /日英翻訳.*Diagnose\.cmd/);
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('#model-notice').hidden === false);
  report.partial_notice = await page.locator('#model-notice').textContent();
  assert.match(report.partial_notice, /^日英翻訳のモデルが見つかりません。英語で入力すれば生成できます。/);
  assert.equal(await page.locator('input[name="model"]:disabled').count(), 0);
  await page.fill('#prompt', phrase);
  await page.click('#submit');
  await page.waitForFunction(() => document.querySelector('#status').classList.contains('error'));
  assert.match(await page.locator('#status').textContent(), /英語で入力してください/);
  await page.close();
}

const report = {with_models: WITH_MODELS};
runChecks('workshop', report, async ({browser, data, start}) => {
  await checkWithoutModels(browser, await start(8791, data.create()), report);
  if (!WITH_MODELS) return;
  await checkWithModels(browser, await start(8792, data.create(MODEL_DIRS)), report);
  await checkWithoutTranslation(browser, await start(8794, data.create(['pixelart-50m', 'ubanova-16'])), report);
});
