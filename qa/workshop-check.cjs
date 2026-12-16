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
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {setTimeout: wait} = require('node:timers/promises');

const APP = path.resolve(__dirname, '..');
const OUT = path.resolve(process.env.QA_OUT || path.join(__dirname, 'out'));
const WITH_MODELS = process.argv.includes('--models');
const PYTHON = process.env.SPRITE_PYTHON ||
  path.join(process.env.LOCALAPPDATA || os.homedir(), 'DotSpriteWorkshop', 'venv-v1', 'Scripts', 'python.exe');
const MODEL_DIRS = ['pixelart-50m', 'ubanova-16', 'translation'];

function loadPlaywright() {
  for (const candidate of [process.env.PLAYWRIGHT_CORE, 'playwright-core'].filter(Boolean)) {
    try { return require(candidate); } catch { /* try next */ }
  }
  throw new Error('playwright-core が見つかりません。PLAYWRIGHT_CORE にフォルダを指定してください。');
}

async function startWorkshop(port, data) {
  const child = spawn(PYTHON, ['-X', 'utf8', 'app.py', '--port', String(port)], {
    cwd: APP, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, SPRITE_DATA: data, PYTHONDONTWRITEBYTECODE: '1'},
  });
  const state = {child, log: ''};
  child.stdout.on('data', chunk => state.log += chunk);
  child.stderr.on('data', chunk => state.log += chunk);
  for (let i = 0; !state.log.includes('Pixel Sprite Maker:'); i++) {
    if (i > 200 || child.exitCode !== null) throw new Error('工房が起動しませんでした\n' + state.log);
    await wait(100);
  }
  return state;
}

// Test images are drawn in the page, so the check needs no files of its own.
async function pngFromPage(page, kind) {
  const base64 = await page.evaluate(kind => {
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    if (kind === 'key') {
      c.width = c.height = 240;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 240, 240);
      g.fillStyle = '#d9a520'; g.beginPath(); g.arc(80, 120, 46, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(80, 120, 20, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#d9a520'; g.fillRect(120, 108, 100, 24); g.fillRect(190, 132, 14, 30); g.fillRect(166, 132, 14, 22);
      g.strokeStyle = '#5a3d08'; g.lineWidth = 6; g.strokeRect(120, 108, 100, 24);
    } else {
      c.width = c.height = 200;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 200);
      const colors = ['#c0392b', '#2e86c1', '#27ae60', '#8e44ad'];
      colors.forEach((color, i) => {
        const x = (i % 2) * 100, y = Math.floor(i / 2) * 100;
        g.fillStyle = color; g.beginPath(); g.arc(x + 50, y + 50, 30, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#222'; g.fillRect(x + 40, y + 40, 8, 8);
      });
    }
    return c.toDataURL('image/png').split(',')[1];
  }, kind);
  return {name: `${kind}.png`, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64')};
}

function watchConsole(page, errors) {
  page.on('pageerror', error => errors.push(`${page.url()} | ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`${page.url()} | ${message.text().slice(0, 200)}`);
  });
}

async function checkWithoutModels(browser, base, report) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, acceptDownloads: true});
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
  await page.click('#motion-play');
  await page.waitForFunction(() => /10コマ/.test(document.querySelector('#motion-status').textContent));
  await page.click('#motion-close');

  // Sheet conversion, 2 x 2.
  await page.goto(base + '/sheet.html');
  await page.locator('#sheet-input').setInputFiles(await pngFromPage(page, 'sheet'));
  await page.fill('#sheet-rows', '2');
  await page.fill('#sheet-cols', '2');
  await page.click('#sheet-convert');
  await page.waitForFunction(() => document.querySelector('#sheet-results').childElementCount === 4);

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
  const page = await browser.newPage({viewport: {width: 1280, height: 900}});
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
  const page = await browser.newPage({viewport: {width: 1280, height: 900}});
  page.setDefaultTimeout(60000);
  const capabilities = await (await page.request.get(base + '/capabilities')).json();
  assert.deepEqual(capabilities.models, {'pixelart-50m': true, 'ubanova-16': true, translation: false});
  const refused = await page.request.post(base + '/generate', {data: {model: 'ubanova-16', prompt: '金色の鍵'}});
  assert.equal(refused.status(), 422);
  assert.match((await refused.json()).error, /日英翻訳.*Diagnose\.cmd/);
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('#model-notice').hidden === false);
  report.partial_notice = await page.locator('#model-notice').textContent();
  assert.match(report.partial_notice, /^日英翻訳のモデルが見つかりません。英語で入力すれば生成できます。/);
  assert.equal(await page.locator('input[name="model"]:disabled').count(), 0);
  await page.fill('#prompt', '金色の鍵');
  await page.click('#submit');
  await page.waitForFunction(() => document.querySelector('#status').classList.contains('error'));
  assert.match(await page.locator('#status').textContent(), /英語で入力してください/);
  await page.close();
}

async function main() {
  fs.mkdirSync(OUT, {recursive: true});
  const {chromium} = loadPlaywright();
  const report = {started: new Date().toISOString(), with_models: WITH_MODELS};
  const temps = [];
  const services = [];
  let browser;
  try {
    browser = await chromium.launch({channel: process.env.QA_BROWSER || 'msedge', headless: true});

    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'dsw-qa-empty-'));
    temps.push(empty);
    const bare = await startWorkshop(8791, empty);
    services.push(bare);
    await checkWithoutModels(browser, 'http://127.0.0.1:8791', report);

    if (WITH_MODELS) {
      const source = path.resolve(process.env.SPRITE_DATA || path.join(APP, 'data'));
      const linked = fs.mkdtempSync(path.join(os.tmpdir(), 'dsw-qa-models-'));
      temps.push(linked);
      // Junctions reuse the installed models without copying 1.2 GB; history goes to the temp folder.
      for (const name of MODEL_DIRS) {
        assert.ok(fs.existsSync(path.join(source, name)), `${source} に ${name} がありません`);
        fs.symlinkSync(path.join(source, name), path.join(linked, name), 'junction');
      }
      const full = await startWorkshop(8792, linked);
      services.push(full);
      await checkWithModels(browser, 'http://127.0.0.1:8792', report);

      const partial = fs.mkdtempSync(path.join(os.tmpdir(), 'dsw-qa-partial-'));
      temps.push(partial);
      for (const name of MODEL_DIRS.filter(name => name !== 'translation')) {
        fs.symlinkSync(path.join(source, name), path.join(partial, name), 'junction');
      }
      const half = await startWorkshop(8794, partial);
      services.push(half);
      await checkWithoutTranslation(browser, 'http://127.0.0.1:8794', report);
    }
    report.result = 'pass';
  } catch (error) {
    report.result = 'fail';
    report.error = String(error.stack || error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    for (const service of services) {
      service.child.kill();
      report[`server_log_${services.indexOf(service)}`] = service.log.slice(-1200);
    }
    await wait(500);
    for (const temp of temps) {
      // Remove the junctions first, and only delete the temp folder once none is left,
      // so a recursive delete can never reach the installed models.
      let linksLeft = false;
      for (const name of MODEL_DIRS) {
        const link = path.join(temp, name);
        try { fs.lstatSync(link); } catch { continue; }
        try { fs.unlinkSync(link); } catch { try { fs.rmdirSync(link); } catch { /* checked below */ } }
        try { fs.lstatSync(link); linksLeft = true; } catch { /* removed */ }
      }
      if (linksLeft) report.cleanup_note = `一時フォルダを残しました（リンクを外せなかったため）: ${temp}`;
      else fs.rmSync(temp, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
    }
    report.finished = new Date().toISOString();
    fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  }
}

main();
