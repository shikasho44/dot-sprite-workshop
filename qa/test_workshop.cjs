'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');

function element() {
  const children = new Map();
  return {
    value: '', dataset: {}, style: {}, children: [], disabled: false,
    classList: {remove() {}, toggle() {}, contains: () => false},
    addEventListener(name, fn) { this[name] = fn; },
    querySelector(name) {
      if (!children.has(name)) children.set(name, element());
      return children.get(name);
    },
    querySelectorAll: () => [],
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    focus() {}, after() {}, setAttribute() {}, setCustomValidity() {}, replaceWith() {},
  };
}

async function workshop() {
  const document = element(), get = name => document.querySelector('#' + name);
  const boxes = [], downloads = [];
  document.createElement = tag => {
    const node = element();
    if (tag === 'input') boxes.push(node);
    return node;
  };
  get('tile').content = {firstElementChild: {cloneNode: element}};
  get('results').querySelectorAll = selector => {
    if (selector !== '.tile:has(input:checked)') return [];
    return boxes.filter(box => box.checked).map(() => {
      const tile = element();
      Object.assign(tile.querySelector('img'), {complete: true, naturalWidth: 32});
      return tile;
    });
  };
  const pending = new Promise(() => {});
  let id = 0;
  const context = vm.createContext({
    document, crypto: {randomUUID: () => 'batch'}, CSS: {escape: x => x},
    window: {addEventListener() {}, removeEventListener() {}},
    WorkshopI18n: {ready: pending, index: String, decimal: String}, t: key => key,
    fetch: () => pending, activeProject: () => 1, projectReady: Promise.resolve(), showHistory() {},
    projectAPI: {request: async () => ({
      history_id: ++id, model: 'pixelart-50m', size: 32, images: ['image' + id], seed: id,
    })},
    PixelTools: {scaled() {}, packSheet() {}, makeZip() {}, download: (_, name) => downloads.push(name)},
  });
  const run = code => vm.runInContext(code, context);
  run(read('app.js'));
  run(read('batch.js'));
  run('syncGenerator = () => {}');
  get('batch-topics').value = 'key\nshield';
  await run("batchMode.start('pixelart-50m')");
  assert.equal(boxes.length, 2);
  boxes[1].checked = true;
  get('results').change();
  return {get, boxes, downloads, run, context};
}

test('reopening a variation and switching modes retain the last batch and selection', async () => {
  const {get, boxes, run} = await workshop();
  const groups = get('results').children.slice();
  const reopen = () => run(`restoreGeneration({prompt: 'shield', input: {parent: 2, data: 'image2'},
    result: {model: 'pixelart-50m', size: 32, images: ['v'], variation: {closeness: 'near'}}}, 3)`);
  reopen();
  assert.equal(get('batch-back').hidden, false);
  await get('variation-back').click();
  assert.deepEqual(get('results').children, groups);
  reopen();
  get('generator').change({target: {name: 'mode', value: 'batch'}});
  assert.deepEqual(get('results').children, groups);
  assert.equal(boxes[1].checked, true);
  assert.equal(get('save-zip').disabled, false);
  reopen();
  get('batch-back').click();
  assert.deepEqual(get('results').children, groups);
});

test('changing the selection during ZIP and sheet saves cannot start duplicate jobs', async () => {
  const {get, boxes, downloads, context} = await workshop();
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  context.PixelTools.toBlob = () => pending;
  const zip = get('save-zip'), sheet = get('save-sheet');
  const savingZip = zip.click();
  boxes[0].checked = true;
  get('results').change();
  assert.ok(zip.disabled && !sheet.disabled);
  const savingSheet = sheet.click();
  boxes[1].checked = false;
  get('results').change();
  assert.ok(zip.disabled && sheet.disabled);
  const duplicates = [zip.click(), sheet.click()];
  boxes[0].checked = false;
  get('results').change();
  finish(new Blob());
  await Promise.all([savingZip, savingSheet, ...duplicates]);
  assert.deepEqual(downloads.sort(), ['dot-sprites-sheet.png', 'dot-sprites.zip']);
  assert.ok(zip.disabled && sheet.disabled);
  boxes[1].checked = true;
  get('results').change();
  assert.ok(!zip.disabled && !sheet.disabled);
});

async function motionEditor() {
  const document = element(), get = name => document.querySelector('#motion-' + name);
  const png = new Blob([readFileSync(path.join(__dirname, '../samples/chest_1.png'))]);
  const frame = {width: 1, height: 1, data: new Uint8ClampedArray(4)};
  const canvas = () => ({
    getContext: () => ({clearRect() {}, drawImage() {}, fillRect() {}, putImageData() {}, getImageData: () => frame}),
    toDataURL: () => 'data:image/png;base64,AAAA',
  });
  for (const name of ['mask', 'preview']) Object.assign(get(name), canvas());
  for (const name of ['size', 'tolerance']) get(name).closest = element;
  const dialog = get('dialog');
  dialog.showModal = () => { dialog.open = true; };
  const samples = ['fire', 'sparkle'].map(effect => {
    const sample = element();
    sample.dataset.sample = effect;
    sample.querySelector('img').decode = async () => {};
    return sample;
  });
  document.createElement = canvas;
  document.getElementById = id => document.querySelector('#' + id);
  document.querySelectorAll = selector => selector === '[data-sample]' ? samples : [];
  const context = vm.createContext({
    document, window: {}, WorkshopI18n: {ready: Promise.resolve()}, t: key => key,
    location: {href: ''}, clearTimeout, Blob, atob, btoa, ImageData: class {},
    matchMedia: () => ({matches: true}), createImageBitmap: async () => ({...frame, close() {}}),
    MotionTools: {EFFECTS: {}, suggestMask: () => Uint8Array.of(1), makeFrames: () => [frame]},
    PixelTools: {canvas, scaled() {}, toBlob: async () => png},
  });
  vm.runInContext(read('project-api.js'), context);
  await vm.runInContext(read('motion.js'), context);
  return {context, get, samples, png, dialog};
}

test('an older sample cannot replace a later sample or a local PNG', async () => {
  const {get, samples: [fire, gem], png} = await motionEditor();
  let decode;
  fire.querySelector('img').decode = () => new Promise(resolve => { decode = resolve; });
  const first = fire.click();
  await gem.click();
  decode();
  await first;
  assert.equal(get('effect').value, 'sparkle');
  assert.equal(get('controls').disabled, false);
  const second = fire.click();
  get('input').files = [png];
  get('input').change();
  decode();
  await second;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get('effect').value, 'sparkle');
  assert.equal(get('controls').disabled, false);
});

test('a delayed Studio response cannot navigate away from a new edit', async () => {
  const {context, get, samples, dialog} = await motionEditor();
  let done;
  context.fetch = () => new Promise(resolve => { done = () => resolve({ok: true, json: async () => ({id: 12})}); });
  dialog.showModal();
  await samples[0].click();
  const sending = get('send').click();
  assert.equal(get('input').disabled, true);
  await samples[1].click();
  assert.equal(get('effect').value, 'fire');
  dialog.open = false;
  dialog.close();
  dialog.showModal();
  await samples[1].click();
  done();
  await sending;
  assert.equal(context.location.href, '');
  assert.equal(get('effect').value, 'sparkle');
  const current = get('send').click();
  done();
  await current;
  assert.equal(context.location.href, '/studio/app/#project-entry-12');
});
