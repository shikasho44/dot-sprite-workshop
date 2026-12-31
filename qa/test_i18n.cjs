'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const ja = JSON.parse(read('locales/ja.json'));
const en = JSON.parse(read('locales/en.json'));
const {translator, choose} = require('../i18n.js');
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

// Only product sources. Studio, QA, build output and language tables have separate ownership.
const excluded = new Set(['game_words.py', 'console_messages.py']);
const exceptions = {
  'app.js': [/^const JAPANESE = \/\[.*\]\/;$/],
  'app.py': [/^JAPANESE = re\.compile\(/, /^request = prompt \+ 'してください' if prompt\.endswith\('に'\) else prompt$/],
};
const sources = ['', 'web/', 'scripts/'].flatMap(folder =>
  fs.readdirSync(path.join(root, folder)).filter(name => /\.(js|html|py)$/.test(name))
    .map(name => folder + name).filter(name => !excluded.has(name)));

function slots(text) {
  return [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
}

test('Japanese and English have the same keys, plural forms and placeholders', () => {
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
  for (const key of Object.keys(ja)) {
    assert.match(key, /^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/);
    const forms = [];
    for (const value of [ja[key], en[key]]) {
      if (typeof value === 'string') forms.push([value]);
      else {
        assert.deepEqual(Object.keys(value).sort(), ['one', 'other'], key);
        forms.push([value.one, value.other]);
      }
    }
    assert.equal(forms[0].length, forms[1].length, key);
    for (const value of forms.flat()) {
      assert.equal(typeof value, 'string', key);
      assert.ok(value.trim(), key);
      assert.deepEqual(slots(value), slots(forms[0][0]), key);
    }
    for (const value of forms[1]) assert.doesNotMatch(value, japanese, key);
  }
});

function checkMarkup(file, source, used) {
  const stack = [];
  for (const [part] of source.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<[^>]*>|[^<]+/g)) {
    if (part.startsWith('</')) { stack.pop(); continue; }
    if (!part.startsWith('<')) {
      if (japanese.test(part)) assert.ok(stack.at(-1), file + ' unmarked text ' + part);
      continue;
    }
    const tag = part.match(/^<(\w+)/)?.[1];
    if (!tag) continue;
    const key = part.match(/\bdata-i18n="([^"]*)"/)?.[1];
    if (key) used.add(key);
    if (!['input', 'img', 'meta', 'link', 'source', 'br'].includes(tag)) stack.push(key);
    const names = new Set();
    const translations = part.match(/data-i18n-attr="([^"]*)"/)?.[1];
    for (const pair of translations?.split(/\s+/) || []) {
      const [name, id] = pair.split(':');
      names.add(name);
      used.add(id);
    }
    for (const [, name, value] of part.matchAll(/([\w-]+)="([^"]*)"/g)) {
      if (japanese.test(value)) assert.ok(names.has(name), file + ' unmarked ' + name + ' ' + value);
    }
  }
}

test('all HTML, client and server keys resolve and every translation has a caller', () => {
  const used = new Set(Array.from(read('setup/get-python.ps1').matchAll(/Stop-WorkshopRepair '(setup\.\w+)'/g), m => m[1]));
  for (const file of sources) {
    const source = read(file);
    if (file.endsWith('.html')) {
      checkMarkup(file, source, used);
    } else if (file.endsWith('.js')) {
      new vm.Script(source, {filename: file});
      const code = source.replace(/^\s*\/\/.*$/gm, '');
      for (const [, key] of code.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) used.add(key);
      for (const [, yes, no] of code.matchAll(/\bt\([^;\n]*?\?\s*['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g)) {
        used.add(yes);
        used.add(no);
      }
    } else {
      for (const [, key] of source.matchAll(/['"]((?:error|history|common|app|web)\.(?!js\b)\w+)['"]/g)) used.add(key);
    }
  }
  assert.deepEqual([...used].filter(k => !Object.hasOwn(ja, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(ja).filter(k => !used.has(k)), [], 'unused keys');
});

test('Japanese text is confined to catalogs, marked HTML defaults and model input handling', () => {
  for (const file of sources) {
    if (file.endsWith('.html')) { checkMarkup(file, read(file), new Set()); continue; }
    const lines = read(file).replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      const code = line.trim();
      if (/^(\/\/|#)/.test(code) || exceptions[file]?.some(rule => rule.test(code))) continue;
      assert.doesNotMatch(code, japanese, file + ':' + (i + 1));
    }
  }
  for (const name of fs.readdirSync(root).filter(name => name.endsWith('.cmd'))) {
    assert.doesNotMatch(read(name), /[^\x00-\x7f]/, name);
  }
});

test('language lookup, fallback order, formatting and legacy errors', () => {
  const names = {ja: '', en: '', 'zh-Hans': '', 'es-419': ''};
  assert.equal(choose(['de', 'ja-JP', 'en-US'], names), 'ja');
  assert.equal(choose(['zh-Hans-CN'], names), 'zh-Hans');
  assert.equal(choose(['es-419'], names), 'es-419');
  assert.equal(choose(['fr'], names), 'en');
  const api = translator('ko', {ko: {a: 'local'}, en: {a: 'A', b: 'B'}, ja: {b: 'other', c: 'C'}});
  assert.deepEqual(['a', 'b', 'c', 'unknown'].map(key => api.t(key)), ['local', 'B', 'C', '']);
  const english = translator('en', {ja, en});
  assert.equal(english.t('batch.selected', {count: 1}), '1 candidate selected');
  assert.equal(english.t('batch.selected', {count: 2}), '2 candidates selected');
  assert.equal(english.t('app.seedValue', {seed: 2147483647}), 'Seed 2147483647');
  assert.equal(english.error({error: '旧エラー'}), '旧エラー');
  assert.equal(english.error({error: '旧エラー', code: 'error.seed', vars: {}}), en['error.seed']);
  assert.match(english.error({code: 'error.models', vars: {models: ['translation']}}), /Japanese-to-English/);
  assert.equal(english.t('history.model', {name: '雪{model}', model: 'A'}), '雪{model} · A');
});

test('desktop preference, language selection, template text and web URL precedence', async () => {
  async function start(web, saved, htmlLang, languages) {
    const requests = [];
    const values = new Map([['dot-sprite-language', saved]]);
    const select = {
      options: [],
      add(option) { this.options.push(option); },
      addEventListener(event, callback) { this[event] = callback; },
    };
    const text = {nodeType: 3, data: ' 再生 '};
    const control = {nodeType: 1};
    const template = {content: {querySelectorAll: selector => selector === '[data-i18n]'
      ? [{dataset: {i18n: 'motion.play'}, childNodes: [control, text]}] : []}};
    const attr = {dataset: {i18nAttr: 'title:app.chest placeholder:app.example'},
      setAttribute(name, value) { this[name] = value; }};
    const document = {
      cookie: '', documentElement: {lang: htmlLang},
      currentScript: {src: 'https://example.test/tools/i18n.js',
        dataset: {languages: JSON.stringify({ja: '日本語', en: 'English'})},
        hasAttribute: name => web && name === 'data-web'},
      querySelectorAll: selector => ({
        '[data-i18n-attr]': [attr], template: [template], '[data-language]': web ? [] : [select],
      })[selector] || [],
    };
    const location = {protocol: 'https:', reload() { this.reloaded = true; }};
    const context = vm.createContext({
      document, location, navigator: {languages}, URL,
      localStorage: {getItem: k => values.get(k), setItem: (k, v) => values.set(k, v)},
      Option: class { constructor(label, code) { this.label = label; this.value = code; } },
      fetch: async url => {
        requests.push(url.pathname);
        return {ok: true, json: async () => url.pathname.endsWith('ja.json') ? ja : en};
      },
    });
    vm.runInContext(read('i18n.js'), context);
    await context.WorkshopI18n.ready;
    return {document, select, location, attr, text, requests, values};
  }
  const desktop = await start(false, null, 'ja', ['en-US']);
  assert.equal(desktop.document.documentElement.lang, 'en');
  assert.equal(desktop.text.data, ' Play ');
  assert.equal(desktop.attr.title, en['app.chest']);
  assert.equal(desktop.attr.placeholder, en['app.example']);
  assert.ok(desktop.requests.includes('/locales/en.json'));
  assert.deepEqual(desktop.select.options.map(option => option.label), ['日本語', 'English']);
  desktop.select.value = 'ja';
  desktop.select.change();
  assert.equal(desktop.values.get('dot-sprite-language'), 'ja');
  assert.ok(desktop.location.reloaded);
  assert.equal((await start(false, 'ja', 'ja', ['en'])).text.data, ' 再生 ');
  const web = await start(true, 'ja', 'en', ['ja-JP']);
  assert.equal(web.text.data, ' Play ');
  assert.ok(web.requests.includes('/tools/locales/en.json'));
  assert.equal(web.location.reloaded, undefined);
});

test('automatic history labels follow the locale while legacy and user names stay untouched', () => {
  const panel = read('project-panel.js');
  const source = panel.slice(panel.indexOf('function historyLabel('), panel.indexOf('function renderHistoryItem('));
  const title = {kind: 'generation', prompt: '鍵', model: 'compare', edited: true, batch: true};
  const label = '過去の名前';
  for (const lang of ['ja', 'en']) {
    const context = vm.createContext({t: translator(lang, {ja, en}).t});
    const format = vm.runInContext(source + '\nhistoryLabel', context);
    assert.equal(format({label}), label);
    assert.equal(format({label: 'My 鍵', title: null}), 'My 鍵');
    assert.equal(format({title, label}), lang === 'en'
      ? '[Batch] 鍵 · Model comparison · Translation edited' : '[まとめ] 鍵 · 2モデル比較 · 英訳を手直し');
    assert.equal(format({title: {kind: 'studio', count: 1}}), lang === 'en' ? 'Studio work · 1 frame' : 'Studioの作業 · 1コマ');
  }
});
