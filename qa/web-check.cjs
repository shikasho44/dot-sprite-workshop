// Web版（dist-web）と「一部を動かす」の確認。サーバーの機能を使わない静的ページとして開く。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {APP, OUT, pngFromPage, pngSize, zipSummary, savedBytes, watchConsole, runChecks} = require('./helpers.cjs');

const ROOT = path.join(APP, 'dist-web');
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.json': 'application/json'};
const report = {};

runChecks('web', report, async ({browser}) => {
  const server = http.createServer((request, response) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (file.endsWith(path.sep)) file += 'index.html';
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { response.writeHead(404).end(); return; }
    response.writeHead(200, {'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(8796, '127.0.0.1', resolve));
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, acceptDownloads: true});
    page.setDefaultTimeout(20000);
    const errors = [], outside = [];
    watchConsole(page, errors);
    page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:8796/')) outside.push(request.url()); });
    const base = 'http://127.0.0.1:8796/';

    // Every page: links work, nothing overflows on a small phone.
    await page.goto(base);
    const names = await page.locator('nav a').evaluateAll(links => links.map(link => link.getAttribute('href')));
    for (const name of names) {
      for (const width of [320, 375, 768, 1280]) {
        await page.setViewportSize({width, height: 800});
        const answer = await page.goto(base + name);
        assert.equal(answer.status(), 200, name);
        await page.waitForLoadState('networkidle');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} が ${width}px ではみ出す`);
      }
    }

    // One picture: settings apply without a button, saving at x4, then on to motion.
    await page.goto(base + 'image.html');
    await page.locator('#file').setInputFiles(await pngFromPage(page, 'key'));
    await page.waitForFunction(() => /key\.png/.test(document.querySelector('#source-name').textContent));
    await page.fill('#size', '48');
    await page.locator('#size').blur();
    await page.waitForFunction(() => document.querySelector('#result').width === 48);
    await page.selectOption('#outline', '#000000');
    await page.selectOption('#scale', '4');
    await page.waitForTimeout(300);
    const png = await savedBytes(page, () => page.click('#save'));
    report.image = {name: png.name, size: pngSize(png.bytes)};
    assert.deepEqual(report.image.size, [192, 192]);
    await page.screenshot({path: path.join(OUT, '20_web_image.png'), fullPage: true});
    await page.click('#animate');
    await page.waitForURL(/motion\.html/);
    await page.waitForFunction(() => !document.querySelector('#motion-controls').disabled);
    report.received = await page.locator('#motion-status').textContent();

    // Motion: every effect plays on a sample, and each file format has the right size.
    await page.locator('[data-sample="fire"]').click();
    await page.waitForFunction(() => /コマ/.test(document.querySelector('#motion-status').textContent));
    const effects = await page.locator('#motion-effect option').evaluateAll(options => options.map(option => option.value));
    assert.equal(effects.length, 8);
    for (const effect of effects) {
      await page.selectOption('#motion-effect', effect);
      await page.click('#motion-auto');
      await page.waitForTimeout(250);
      report['motion_' + effect] = await page.locator('#motion-status').textContent();
    }
    await page.locator('[data-sample="fire"]').click();
    await page.selectOption('#motion-frames', '8');
    await page.selectOption('#motion-scale', '4');
    await page.waitForFunction(() => /8コマ/.test(document.querySelector('#motion-status').textContent));
    const gif = await savedBytes(page, () => page.click('#motion-gif'));
    assert.equal(gif.bytes.subarray(0, 6).toString(), 'GIF89a');
    assert.deepEqual([gif.bytes.readUInt16LE(6), gif.bytes.readUInt16LE(8)], [128, 128]);
    const apng = await savedBytes(page, () => page.click('#motion-apng'));
    assert.ok(apng.bytes.includes(Buffer.from('acTL')));
    const sheet = await savedBytes(page, () => page.click('#motion-sheet'));
    report.motion_sheet = pngSize(sheet.bytes);
    assert.deepEqual(report.motion_sheet, [1024, 128]);
    const zip = await savedBytes(page, () => page.click('#motion-export'));
    report.motion_zip = {name: zip.name, ...zipSummary(zip.bytes)};
    assert.ok(report.motion_zip.count >= 12);
    fs.writeFileSync(path.join(OUT, 'motion.gif'), gif.bytes);
    fs.writeFileSync(path.join(OUT, 'motion.zip'), zip.bytes);

    // Undo, and picking similar colors.
    const painted = () => page.locator('#motion-mask').evaluate(canvas => {
      const {data} = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      return data.reduce((sum, value) => (sum * 31 + value) >>> 0, 7);
    });
    const start = await painted();
    await page.click('#motion-clear');
    assert.notEqual(await painted(), start);
    await page.click('#motion-undo');
    await page.locator('#motion-mask').blur();
    await page.check('#motion-similar');
    await page.screenshot({path: path.join(OUT, '21_web_motion.png'), fullPage: true});

    report.console_errors = errors;
    report.outside_requests = outside;
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, [], '外部への通信がある');
  } finally { server.close(); }
});
