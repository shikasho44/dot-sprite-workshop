// Shared by the browser checks: start the workshop on temporary data, drive a page, clean up.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {setTimeout: wait} = require('node:timers/promises');

const APP = path.resolve(__dirname, '..');
const OUT = path.resolve(process.env.QA_OUT || path.join(__dirname, 'out'));
const PYTHON = process.env.SPRITE_PYTHON ||
  path.join(process.env.LOCALAPPDATA || os.homedir(), 'DotSpriteWorkshop', 'venv-v1', 'Scripts', 'python.exe');
const MODEL_DIRS = ['pixelart-50m', 'ubanova-16', 'translation'];
const PIXEL_PRESETS = Object.fromEntries(Object.entries(require(path.join(APP, 'pixel-tools.js')).PRESETS)
  .map(([key, preset]) => [key, preset.colors]));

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
  for (let i = 0; !state.log.includes(`http://127.0.0.1:${port}/`); i++) {
    if (i > 200 || child.exitCode !== null) {
      child.kill();
      throw new Error('工房が起動しませんでした\n' + state.log);
    }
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

// Four 8 x 8 dot sprites in three colors each, for the grid-restore check.
const DOT_COLORS = [['#c0392b', '#7b241c', '#f5b041'], ['#2e86c1', '#1b4f72', '#85c1e9'], ['#27ae60', '#145a32', '#f4d03f'], ['#8e44ad', '#4a235a', '#d7bde2']];
const DOT_SPRITES = DOT_COLORS.map((colors, s) => Array.from({length: 64}, (_, i) => {
  const x = i % 8, y = Math.floor(i / 8);
  if ((x + y + s) % 7 === 0) return null;
  return colors[(x * 3 + y * 5 + s) % 3];
}));

async function pixelSheet(page, scale) {
  const base64 = await page.evaluate(({sprites, scale}) => {
    const c = document.createElement('canvas');
    c.width = c.height = 200;
    // Transparent background: a 1-dot hole on a white sheet stays white (background removal keeps
    // small enclosed areas), which would test the cutout rather than the grid.
    const g = c.getContext('2d');
    sprites.forEach((dots, s) => {
      const ox = (s % 2) * 100 + 50 - 4 * scale, oy = Math.floor(s / 2) * 100 + 50 - 4 * scale;
      dots.forEach((color, i) => {
        if (!color) return;
        g.fillStyle = color;
        g.fillRect(ox + (i % 8) * scale, oy + Math.floor(i / 8) * scale, scale, scale);
      });
    });
    return c.toDataURL('image/png').split(',')[1];
  }, {sprites: DOT_SPRITES, scale});
  return {name: 'pixel-sheet.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64')};
}

function pngSize(buffer) {
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
}

function zipSummary(buffer) {
  const count = buffer.readUInt16LE(buffer.length - 22 + 10);
  const nameLength = buffer.readUInt16LE(26);
  return {count, firstPng: pngSize(buffer.subarray(30 + nameLength))};
}

async function savedBytes(page, click) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  return {name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path())};
}

// Colors used by the result images on the page, as #rrggbb.
function imageColors(page, selector) {
  return page.locator(selector).evaluateAll(async images => {
    const seen = new Set();
    for (const image of images) {
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.naturalWidth; c.height = image.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(image, 0, 0);
      const {data} = g.getImageData(0, 0, c.width, c.height);
      for (let p = 0; p < data.length; p += 4) {
        if (data[p + 3]) seen.add('#' + [data[p], data[p + 1], data[p + 2]].map(v => v.toString(16).padStart(2, '0')).join(''));
      }
    }
    return [...seen];
  });
}

function watchConsole(page, errors) {
  page.on('pageerror', error => errors.push(`${page.url()} | ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`${page.url()} | ${message.text().slice(0, 200)}`);
  });
}


// Temporary data folders. `models` are linked with junctions, so 1.2 GB is not copied and the
// history of the person running the check stays untouched.
class TemporaryData {
  constructor() { this.folders = []; }

  create(models = []) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dsw-qa-'));
    this.folders.push(folder);
    const source = path.resolve(process.env.SPRITE_DATA || path.join(APP, 'data'));
    for (const name of models) {
      assert.ok(fs.existsSync(path.join(source, name)), `${source} に ${name} がありません`);
      fs.symlinkSync(path.join(source, name), path.join(folder, name), 'junction');
    }
    return folder;
  }

  // Remove the junctions first, and only delete a folder once none is left, so a recursive delete
  // can never reach the installed models.
  remove() {
    const kept = [];
    for (const folder of this.folders) {
      let linksLeft = false;
      for (const name of MODEL_DIRS) {
        const link = path.join(folder, name);
        try { fs.lstatSync(link); } catch { continue; }
        try { fs.unlinkSync(link); } catch { try { fs.rmdirSync(link); } catch { /* checked below */ } }
        try { fs.lstatSync(link); linksLeft = true; } catch { /* removed */ }
      }
      if (linksLeft) kept.push(folder);
      else fs.rmSync(folder, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
    }
    return kept;
  }
}

async function runChecks(name, report, body) {
  fs.mkdirSync(OUT, {recursive: true});
  const {chromium} = loadPlaywright();
  const data = new TemporaryData(), services = [];
  report.started = new Date().toISOString();
  let browser;
  try {
    browser = await chromium.launch({channel: process.env.QA_BROWSER || 'msedge', headless: true});
    await body({browser, data, start: async (port, folder) => {
      const service = await startWorkshop(port, folder);
      services.push(service);
      return `http://127.0.0.1:${port}`;
    }});
    report.result = 'pass';
  } catch (error) {
    report.result = 'fail';
    report.error = String(error.stack || error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    services.forEach((service, index) => {
      service.child.kill();
      report[`server_log_${index}`] = service.log.slice(-1200);
    });
    await wait(500);
    const kept = data.remove();
    if (kept.length) report.cleanup_note = `リンクを外せなかった一時フォルダを残しました: ${kept.join('、')}`;
    report.finished = new Date().toISOString();
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  }
}

module.exports = {APP, OUT, MODEL_DIRS, PIXEL_PRESETS, DOT_SPRITES, pngFromPage, pixelSheet, pngSize, zipSummary,
  savedBytes, imageColors, watchConsole, runChecks};
