'use strict';

const WorkshopI18n = (() => {
  function choose(languages, names) {
    for (const preference of languages) {
      let tag = preference.toLowerCase();
      while (tag) {
        const match = Object.keys(names).find(name => name.toLowerCase() === tag);
        if (match) return match;
        tag = tag.slice(0, Math.max(0, tag.lastIndexOf('-')));
      }
    }
    return 'en';
  }

  function translator(lang, catalogs) {
    const numbers = new Intl.NumberFormat(lang, {useGrouping: false});
    const plurals = new Map();
    const dates = new Intl.DateTimeFormat(lang, {
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    const index = new Intl.NumberFormat(lang, {minimumIntegerDigits: 2}).format;
    const decimal = (number, digits) => new Intl.NumberFormat(lang, {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(number);
    function t(key, vars = {}) {
      for (const code of [lang, 'en', 'ja']) {
        const catalog = catalogs[code];
        if (!catalog || !Object.hasOwn(catalog, key)) continue;
        const value = catalog[key];
        let text = value;
        if (value && typeof value === 'object') {
          if (!plurals.has(code)) plurals.set(code, new Intl.PluralRules(code));
          text = value[plurals.get(code).select(vars.count)] ?? value.other;
        }
        if (text) return text.replace(/\{(\w+)\}/g, (_, name) => {
          const item = vars[name];
          return typeof item === 'number' ? numbers.format(item) : item ?? '';
        });
      }
      return '';
    }

    function apply(root) {
      for (const element of root.querySelectorAll('[data-i18n]')) {
        const key = element.dataset.i18n;
        if (key === 'web.rights') {
          const link = element.querySelector('a');
          const [before, after] = t(key, {terms: '\0'}).split('\0');
          if (link && after !== undefined) element.replaceChildren(before, link, after);
          continue;
        }
        const node = [...element.childNodes].find(child => child.nodeType === 3 && child.data.trim());
        const count = element.dataset.i18nCount;
        const value = t(key, count === undefined ? {} : {count: Number(count)});
        if (node && value) node.data = node.data.replace(node.data.trim(), () => value);
        else if (!element.childNodes.length && value) element.textContent = value;
      }
      for (const element of root.querySelectorAll('[data-i18n-attr]')) {
        for (const pair of element.dataset.i18nAttr.split(/\s+/)) {
          const [name, key] = pair.split(':');
          const value = t(key);
          if (value) element.setAttribute(name, value);
        }
      }
      for (const template of root.querySelectorAll('template')) apply(template.content);
    }

    function error(body) {
      const vars = {...body.vars};
      if (Array.isArray(vars.models)) {
        vars.models = vars.models.map(name => name === 'translation' ? t('app.translator') : name).join(t('common.list'));
      }
      return (body.code && t(body.code, vars)) || body.error || t('project.error');
    }
    return {lang, t, apply, error, decimal, index, date: dates.format, translator, choose};
  }

  if (typeof module !== 'undefined') {
    return translator('ja', {ja: require('./locales/ja.json'), en: require('./locales/en.json')});
  }

  const script = document.currentScript;
  const web = script.hasAttribute('data-web');
  const studio = script.hasAttribute('data-studio');
  const storageKey = 'dot-sprite-language';
  const names = JSON.parse(script.dataset.languages || '{}');
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage is optional. */ }
  if (!saved && !web) {
    const cookie = document.cookie.match(/(?:^|; *)workshop-lang=([A-Za-z0-9-]+)/);
    saved = cookie?.[1];
  }
  const lang = web ? document.documentElement.lang
    : Object.hasOwn(names, saved) ? saved : choose(navigator.languages, names);
  const catalogs = {};
  const api = translator(lang, catalogs);
  if (!studio) {
    globalThis.t = api.t;
    document.documentElement.lang = lang;
  }

  async function load(code) {
    const path = (web ? './locales/' : '/locales/') + code + '.json';
    try {
      const response = await fetch(new URL(path, script.src));
      if (response.ok) catalogs[code] = await response.json();
    } catch { /* Another catalog can supply the fallback. */ }
  }

  async function initialize() {
    if (web && location.protocol === 'file:') {
      // Local files cannot fetch JSON or draw external PNGs to a readable canvas.
      await new Promise(resolve => {
        const offline = document.createElement('script');
        offline.src = new URL('./locales/offline.js', script.src);
        offline.onload = offline.onerror = resolve;
        document.head.append(offline);
      });
      if (globalThis.workshopOffline) {
        Object.assign(catalogs, workshopOffline.catalogs);
        for (const img of document.querySelectorAll('img[src*="samples/"]')) {
          img.src = workshopOffline.samples[img.src.split('/').at(-1)];
        }
      }
    } else {
      await Promise.all([...new Set([lang, 'en', 'ja'])].map(load));
    }
    if (studio) return;
    api.apply(document);
    for (const select of document.querySelectorAll('[data-language]')) {
      for (const [code, name] of Object.entries(names)) {
        const option = new Option(name, code, false, code === lang);
        option.lang = code;
        select.add(option);
      }
      select.addEventListener('change', () => {
        try { localStorage.setItem(storageKey, select.value); } catch { /* Also keep the cookie. */ }
        document.cookie = 'workshop-lang=' + select.value + '; Path=/; Max-Age=31536000; SameSite=Strict';
        location.reload();
      });
    }
    for (const link of document.querySelectorAll('a[hreflang]')) {
      link.addEventListener('click', () => {
        try { localStorage.setItem(storageKey, link.hreflang); } catch { /* URL remains authoritative. */ }
      });
    }
  }
  api.ready = initialize();
  return api;
})();
if (typeof module !== 'undefined') module.exports = WorkshopI18n;
else globalThis.WorkshopI18n = WorkshopI18n;
