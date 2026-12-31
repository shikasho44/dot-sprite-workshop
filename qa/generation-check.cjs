// モデル有りの確認（variation と batch を別々に流せる。引数なしは両方）: まとめて作る、番号の再現、似た別案、履歴の作り直し・改名・削除。
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {OUT, zipSummary, savedBytes, watchConsole, runChecks} = require('./helpers.cjs');

const report = {}, errors = [], checks = {variation, batch};
const sources = page => page.locator('#results .tile img').evaluateAll(images => images.map(image => image.src));
const idle = page => page.waitForFunction(() => !document.querySelector('#submit').disabled);

const parts = process.argv.slice(2).filter(name => name in checks);

async function open(browser, base) {
  const page = await browser.newPage({locale: 'ja-JP', viewport: {width: 1280, height: 900}, acceptDownloads: true});
  page.setDefaultTimeout(150000);
  watchConsole(page, errors);
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('#model-notice').hidden);
  return page;
}

async function variation(browser, base) {
  const page = await open(browser, base);
  for (const seed of [-1, 2147483648, 1.5, true, '7']) {
    const answer = await page.request.post(base + '/generate', {data: {model: 'ubanova-16', prompt: 'key', seed}});
    assert.equal(answer.status(), 400, `seed ${seed}`);
  }

  // The same number gives the same four pictures.
  await page.locator('#seed-options summary').click();
  await page.fill('#seed', '4242');
  await page.fill('#prompt', 'golden key');
  const runs = [];
  for (let i = 0; i < 2; i++) {
    const started = Date.now();
    await page.click('#submit');
    await page.waitForFunction(() => document.querySelector('#submit').disabled);
    await idle(page);
    runs.push({ms: Date.now() - started, images: await sources(page)});
  }
  report.generate_ms = runs.map(run => run.ms);
  assert.match(await page.locator('#result-seed').textContent(), /4242/);
  assert.equal(new Set(runs[0].images).size, 4);
  assert.deepEqual(runs[0].images, runs[1].images, '同じ番号で同じ絵にならない');
  await page.locator('.results').screenshot({path: path.join(OUT, '10_seed.png')});

  // Variations: closer ones stay nearer to the source.
  const difference = (a, b) => page.evaluate(async ([a, b]) => {
    const pixels = async src => {
      const image = new Image(); image.src = src; await image.decode();
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const g = c.getContext('2d'); g.drawImage(image, 0, 0);
      return g.getImageData(0, 0, 32, 32).data;
    };
    const [x, y] = [await pixels(a), await pixels(b)];
    return x.reduce((sum, value, i) => sum + Math.abs(value - y[i]), 0) / x.length;
  }, [a, b]);
  const original = runs[1].images[1];
  report.variation_difference = {};
  await page.fill('#seed', '');
  for (const closeness of ['near', 'far']) {
    await page.selectOption('#closeness', closeness);
    await page.locator('#results .tile').nth(1).getByRole('button', {name: '似た別案'}).click();
    await page.waitForFunction(() => !document.querySelector('#variation-source').hidden);
    await idle(page);
    const made = await sources(page);
    assert.equal(made.length, 4);
    const values = [];
    for (const image of made) values.push(await difference(original, image));
    report.variation_difference[closeness] = values.map(value => Math.round(value * 10) / 10);
    await page.locator('.results').screenshot({path: path.join(OUT, `11_variation_${closeness}.png`)});
    await page.click('#variation-back');
    assert.deepEqual(await sources(page), runs[1].images, '元の候補に戻らない');
  }
  const mean = values => values.reduce((a, b) => a + b) / values.length;
  assert.ok(mean(report.variation_difference.near) > 0);
  assert.ok(mean(report.variation_difference.near) < mean(report.variation_difference.far), '近い別案のほうが遠い');
}

async function batch(browser, base) {
  const page = await open(browser, base);
  // A list of subjects, with a repeated line, on the smaller model.
  await page.locator('input[name="mode"][value="batch"]').check();
  await page.locator('input[name="model"][value="ubanova-16"]').check();
  await page.fill('#batch-topics', '金色の鍵\n\n銀の盾\n金色の鍵\n赤い薬瓶');
  await page.click('#submit');
  await page.waitForFunction(() => document.querySelectorAll('#results .result-group').length === 3);
  await idle(page);
  report.batch_status = await page.locator('#status').textContent();
  assert.equal(await page.locator('#results .tile').count(), 12);
  assert.equal(await page.locator('#save-zip').isDisabled(), true);
  await page.click('#batch-first');
  await page.locator('#results .tile input[type=checkbox]').nth(1).check();
  report.batch_count = await page.locator('#batch-count').textContent();
  await page.selectOption('#save-scale', '2');
  const zip = await savedBytes(page, () => page.click('#save-zip'));
  report.batch_zip = {name: zip.name, ...zipSummary(zip.bytes)};
  assert.deepEqual([report.batch_zip.count, ...report.batch_zip.firstPng], [4, 32, 32]);
  await page.screenshot({path: path.join(OUT, '12_batch.png'), fullPage: true});

  // History: run again, rename, delete.
  await page.locator('#projects details summary').click();
  const rows = page.locator('#project-history li');
  await rows.first().waitFor();
  const before = await rows.count();
  assert.match(await rows.first().locator('strong').textContent(), /まとめ/);
  await rows.first().getByRole('button', {name: '同じ指示でもう一度'}).click();
  await page.waitForFunction(() => document.querySelector('#submit').disabled);
  await idle(page);
  await page.waitForFunction(count => document.querySelectorAll('#project-history li').length === count, before + 1);
  page.once('dialog', dialog => dialog.accept('お気に入りの薬瓶'));
  await rows.first().getByRole('button', {name: '名前を変更'}).click();
  await page.waitForFunction(() => document.querySelector('#project-history li strong').textContent === 'お気に入りの薬瓶');
  page.once('dialog', dialog => dialog.accept());
  await rows.first().getByRole('button', {name: '削除'}).click();
  await page.waitForFunction(count => document.querySelectorAll('#project-history li').length === count, before);
  assert.notEqual(await rows.first().locator('strong').textContent(), 'お気に入りの薬瓶');
}

const names = parts.length ? parts : Object.keys(checks);
runChecks('generation-' + names.join('-'), report, async ({browser, data, start}) => {
  const port = names[0] === 'batch' ? 8797 : 8795;
  const base = await start(port, data.create(['pixelart-50m', 'ubanova-16', 'translation']));
  for (const name of names) await checks[name](browser, base);
  report.console_errors = errors;
  assert.deepEqual(errors, []);
});
