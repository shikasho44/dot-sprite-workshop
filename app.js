const form = document.querySelector('#generator');
const promptField = document.querySelector('#prompt');
const submit = document.querySelector('#submit');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const tile = document.querySelector('#tile');
const translation = document.querySelector('#translation');
const translationText = document.querySelector('#translation-text');
const translationRetry = document.querySelector('#translation-retry');
const referenceFields = document.querySelector('#reference-fields');
const referenceInput = document.querySelector('#reference-image');
const referenceError = document.querySelector('#reference-error');
const textModels = document.querySelector('#text-models');
const textExamples = document.querySelector('#text-examples');
const modelNotice = document.querySelector('#model-notice');
const promptLabel = document.querySelector('label[for="prompt"]');
const JAPANESE = /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ々]/;
const MODEL_LABELS = {'pixelart-50m': 'pixelart-50m', 'ubanova-16': 'UbaNova-16', translation: '日英翻訳'};
let imageEdit = false;
// null until /capabilities answers. Older servers do not report models; treat them as installed.
let installed = null;
let repairHint = '';
// The request the shown translation came from, so a corrected translation reuses it.
let translationSource = null;
const workshopCapabilities = fetch('/capabilities')
  .then(response => response.ok ? response.json() : {})
  .catch(() => ({}));

function makeTiles(images, filePrefix) {
  return images.map((url, index) => {
    const node = tile.content.firstElementChild.cloneNode(true);
    const image = node.querySelector('img');
    const link = node.querySelector('a');
    const number = index + 1;
    image.src = url;
    image.alt = `候補 ${number}`;
    node.querySelector('span').textContent = String(number).padStart(2, '0');
    link.href = url;
    link.download = `${filePrefix}-${number}.png`;
    link.setAttribute('aria-label', `候補 ${number} をPNGで保存`);
    return node;
  });
}

function modelName(model) {
  return model === 'ubanova-16' ? 'UbaNova-16' : 'pixelart-50m';
}

function batchTiles(batch) {
  return makeTiles(batch.images.map(image => 'data:image/png;base64,' + image), `${batch.model}-${batch.seed}`);
}

function batchDetails(batch) {
  const loading = batch.load_seconds ? ` · 初回読込 ${batch.load_seconds.toFixed(2)}秒` : '';
  return `${batch.size} × ${batch.size} px · 生成 ${batch.seconds.toFixed(2)}秒${loading}`;
}

function resultGroup(name, details, items) {
  const group = document.createElement('section');
  group.className = 'result-group';
  const title = document.createElement('h3');
  title.textContent = name;
  const note = document.createElement('p');
  note.textContent = details;
  const grid = document.createElement('div');
  grid.className = items.length === 1 ? 'original-tile' : 'tiles';
  grid.append(...items);
  group.append(title, note, grid);
  return group;
}

function showBatches(data) {
  if (data.model === 'reference') {
    showReference(data);
    return;
  }
  const comparing = data.model === 'compare';
  const edited = data.translation_edited ? ' · 英訳を手直し' : '';
  results.className = comparing ? 'comparison' : 'tiles';
  if (!comparing) {
    results.replaceChildren(...batchTiles(data));
    status.textContent = `${modelName(data.model)} · ${batchDetails(data)}${edited}`;
    return;
  }
  results.replaceChildren(...data.batches.map(batch => {
    const group = resultGroup(modelName(batch.model), batchDetails(batch), batchTiles(batch));
    group.dataset.model = batch.model;
    return group;
  }));
  status.textContent = '2モデル · 計8案' + edited;
}

function finishNote(data) {
  const size = data.size || 32;
  const finish = data.finish;
  if (!finish) return `${size} × ${size} px`;
  const palette = finish.palette ? ` · 配色${finish.palette.length}色` : '';
  return `${size} × ${size} px · ${finish.colors}色まで${palette}`;
}

function showReference(data) {
  const note = finishNote(data);
  const groups = [
    ['変換見本', `元の形と色を残した${note}`,
      makeTiles(['data:image/png;base64,' + data.original], `original-${data.seed}`)],
  ];
  if (data.images.length) {
    groups.push(['AIで描き直した4案', `FLUX.2 Klein 4B · ${note} · ${data.seconds.toFixed(1)}秒`,
      makeTiles(data.images.map(image => 'data:image/png;base64,' + image), `reference-${data.seed}`)]);
  }
  results.className = 'reference-results';
  results.replaceChildren(...groups.map(([name, detail, items]) => resultGroup(name, detail, items)));
  status.textContent = data.images.length ? '変換見本1枚 · AI 4案' : `変換見本1枚 · ${note}`;
}

function referenceData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('画像を読み込めませんでした。'));
    reader.readAsDataURL(file);
  });
}

function setReferenceFile(file) {
  const selection = new DataTransfer();
  selection.items.add(file);
  referenceInput.files = selection.files;
  referenceInput.dispatchEvent(new Event('change', {bubbles: true}));
}

function showGeneration(data, prompt) {
  showBatches(data);
  applySaveScale();
  translationText.value = data.translation || '';
  translation.hidden = !data.translation;
  translationSource = data.translation ? {prompt} : null;
}

function restoreGeneration(saved) {
  const data = saved.result;
  const reference = data.model === 'reference';
  document.querySelector(reference ? 'input[value="reference"]' : 'input[value="text"]').checked = true;
  if (!reference) document.querySelector('input[name="model"][value="' + CSS.escape(data.model) + '"]').checked = true;
  referenceInput.value = '';
  if (reference && saved.input?.data) {
    const file = projectAPI.files([{data: saved.input.data, name: saved.input.name || 'reference.png'}])[0];
    setReferenceFile(file);
  }
  promptField.value = saved.prompt || '';
  status.classList.remove('error');
  syncGenerator();
  showGeneration(data, saved.prompt || '');
}

results.replaceChildren(...makeTiles(Array.from({length: 4}, (_, i) => `/sample/${i + 1}.png`), 'sample-chest'));

// ---- Finish options for "画像から作る"
const finishSize = document.querySelector('#finish-size');
const finishMargin = document.querySelector('#finish-margin');
const finishColors = document.querySelector('#finish-colors');
const finishPalette = document.querySelector('#finish-palette');
const finishFileField = document.querySelector('#finish-file-field');
const finishFile = document.querySelector('#finish-file');
const finishSwatches = document.querySelector('#finish-swatches');
let finishCustom = null;
for (const [key, {label}] of Object.entries(PixelTools.PRESETS)) {
  finishPalette.querySelector('option[value="file"]').before(new Option(label, 'preset:' + key));
}

function finishPaletteColors() {
  const value = finishPalette.value;
  if (value.startsWith('preset:')) return PixelTools.PRESETS[value.slice(7)].colors.map(PixelTools.hexToRgb);
  if (value === 'file') return finishCustom;
  return null;
}

function syncFinish() {
  finishFileField.hidden = finishPalette.value !== 'file';
  const palette = finishPaletteColors();
  finishSwatches.replaceChildren(...(palette || []).map(rgb => {
    const chip = document.createElement('span');
    chip.className = 'swatch';
    chip.title = PixelTools.rgbToHex(rgb);
    chip.style.background = PixelTools.rgbToHex(rgb);
    return chip;
  }));
  finishSwatches.hidden = !palette;
}
finishPalette.addEventListener('change', syncFinish);
finishFile.addEventListener('change', async () => {
  referenceError.textContent = '';
  finishCustom = null;
  const file = finishFile.files[0];
  if (file) {
    try { finishCustom = await PixelTools.readPaletteFile(file); } catch (error) {
      referenceError.textContent = error.message;
      finishFile.value = '';
    }
  }
  syncFinish();
});

function finishSettings() {
  const size = Number(finishSize.value), margin = Number(finishMargin.value);
  if (size - margin * 2 < 8) throw new Error('余白を減らすか、大きさを大きくしてください。');
  const palette = finishPaletteColors();
  if (finishPalette.value === 'file' && !palette) throw new Error('配色ファイルを選んでください。');
  return {size, margin, colors: Number(finishColors.value), palette: palette ? palette.map(PixelTools.rgbToHex) : null};
}

// ---- Saving at a scale, as a ZIP, or as one sheet. Thumbnails and Studio always use the original dots.
const saveScale = document.querySelector('#save-scale');
const saveZip = document.querySelector('#save-zip');
const saveSheet = document.querySelector('#save-sheet');
let scaleRevision = 0;

function scaleFactorForSave() {
  return Number(saveScale.value) || 1;
}

async function loadedImage(image) {
  if (!image.complete || !image.naturalWidth) await image.decode();
  return image;
}

async function applySaveScale() {
  const revision = ++scaleRevision;
  const factor = scaleFactorForSave();
  for (const node of results.querySelectorAll('.tile')) {
    const image = node.querySelector('img');
    const link = node.querySelector('a[download]');
    if (factor === 1) { link.href = image.src; continue; }
    try {
      const url = PixelTools.scaled(await loadedImage(image), factor).toDataURL('image/png');
      if (revision === scaleRevision) link.href = url;
    } catch { link.href = image.src; }
  }
}
saveScale.addEventListener('change', applySaveScale);

function shownTiles() {
  return [...results.querySelectorAll('.tile')].map(node => ({
    image: node.querySelector('img'), name: node.querySelector('a[download]').download,
  }));
}

function bundleName(tiles, suffix) {
  const factor = scaleFactorForSave();
  const base = tiles[0].name.replace(/-\d+\.png$/, '') || 'dot-sprites';
  return `${base}${factor > 1 ? '-x' + factor : ''}${suffix}`;
}

saveZip.addEventListener('click', async () => {
  const tiles = shownTiles();
  if (!tiles.length) return;
  saveZip.disabled = true;
  try {
    const factor = scaleFactorForSave();
    const entries = [];
    for (const {image, name} of tiles) {
      entries.push({name, blob: await PixelTools.toBlob(PixelTools.scaled(await loadedImage(image), factor))});
    }
    PixelTools.download(await PixelTools.makeZip(entries), bundleName(tiles, '.zip'));
  } catch (error) {
    status.classList.add('error');
    status.textContent = error.message || 'ZIPを作れませんでした。';
  } finally { saveZip.disabled = false; }
});

saveSheet.addEventListener('click', async () => {
  const tiles = shownTiles();
  if (!tiles.length) return;
  saveSheet.disabled = true;
  try {
    const images = await Promise.all(tiles.map(tile => loadedImage(tile.image)));
    const columns = images.length <= 5 ? images.length : 4;
    const sheet = PixelTools.packSheet(images, columns, scaleFactorForSave());
    PixelTools.download(await PixelTools.toBlob(sheet), bundleName(tiles, '-sheet.png'));
  } catch (error) {
    status.classList.add('error');
    status.textContent = error.message || 'シートを作れませんでした。';
  } finally { saveSheet.disabled = false; }
});

function modelAvailable(value) {
  if (!installed) return true;
  return value === 'compare' ? installed['pixelart-50m'] && installed['ubanova-16'] : installed[value] !== false;
}

function syncModels() {
  const radios = [...document.querySelectorAll('input[name="model"]')];
  for (const radio of radios) {
    const available = modelAvailable(radio.value);
    radio.disabled = !available;
    const label = radio.closest('.model');
    let badge = label.querySelector('.missing');
    if (!available && !badge) {
      badge = document.createElement('em');
      badge.className = 'missing';
      badge.textContent = '未導入';
      label.querySelector('span').firstChild.after(badge);
    }
    if (available) badge?.remove();
  }
  const checked = radios.find(radio => radio.checked);
  if (checked?.disabled) {
    const fallback = radios.find(radio => !radio.disabled);
    if (fallback) fallback.checked = true;
  }
  if (!installed) {
    modelNotice.hidden = true;
    return;
  }
  const missing = ['pixelart-50m', 'ubanova-16', 'translation'].filter(name => installed[name] === false);
  const anyTextModel = installed['pixelart-50m'] || installed['ubanova-16'];
  const lines = [];
  if (missing.length === 1 && missing[0] === 'translation') {
    lines.push('日英翻訳のモデルが見つかりません。英語で入力すれば生成できます。');
  } else if (missing.length) {
    // Name every missing model in one sentence.
    lines.push(`${missing.map(name => MODEL_LABELS[name]).join('・')}のモデルがこのPCに見つかりません。`);
    if (missing.includes('translation') && anyTextModel) lines.push('日本語は使えませんが、英語で入力すれば生成できます。');
  }
  modelNotice.textContent = lines.length ? lines.join('') + repairHint : '';
  modelNotice.hidden = !lines.length;
}

function textGenerationBlocked() {
  return !document.querySelector('input[name="model"]:checked:not(:disabled)');
}

function syncGenerator() {
  syncModels();
  const values = new FormData(form);
  const imageMode = values.get('mode') === 'reference';
  const previewOnly = imageMode && !imageEdit;
  referenceFields.hidden = !imageMode;
  referenceInput.required = imageMode;
  textModels.hidden = imageMode;
  textExamples.hidden = imageMode;
  document.querySelector('#reference-setup').hidden = !previewOnly;
  document.querySelector('#prompt-hint').hidden = previewOnly;
  promptLabel.hidden = promptField.hidden = previewOnly;
  promptField.required = !previewOnly;
  promptLabel.textContent = imageMode ? '画像に加えたい変更' : '描きたいもの';
  promptField.placeholder = imageMode ? '例　金色に…' : '例　金色の鍵…';
  submit.textContent = imageMode ? (previewOnly ? '変換見本を作る' : '見本と4案を生成')
    : (values.get('model') === 'compare' ? '各4案を生成' : '4案を生成');
  if (!imageMode && textGenerationBlocked()) submit.textContent = 'モデルを入れると生成できます';
}
workshopCapabilities.then(value => {
  imageEdit = value.image_edit === true;
  if (value.models && typeof value.models === 'object') installed = value.models;
  repairHint = typeof value.repair_hint === 'string' ? value.repair_hint : '';
  syncGenerator();
});
form.addEventListener('change', event => {
  if (event.target.name === 'mode' || event.target.name === 'model') {
    referenceError.textContent = '';
    syncGenerator();
  }
});
referenceInput.addEventListener('change', () => { referenceError.textContent = ''; });

for (const example of document.querySelectorAll('[data-prompt]')) {
  example.addEventListener('click', () => {
    promptField.value = example.dataset.prompt;
    promptField.focus();
  });
}

function setBusy(busy) {
  submit.disabled = busy;
  translationRetry.disabled = busy;
  results.setAttribute('aria-busy', String(busy));
}

async function runGeneration(english = null) {
  if (submit.disabled) return;
  const values = new FormData(form);
  const isReference = values.get('mode') === 'reference';
  const previewOnly = isReference && !imageEdit;
  if (english !== null) promptField.value = translationSource.prompt;
  const prompt = promptField.value.trim();
  if (!isReference && textGenerationBlocked()) {
    status.classList.add('error');
    status.textContent = modelNotice.textContent || 'モデルを選んでください。';
    return;
  }
  if (!previewOnly && !prompt) {
    promptField.value = '';
    promptField.reportValidity();
    return;
  }
  if (!isReference && english === null && installed?.translation === false && JAPANESE.test(prompt)) {
    status.classList.add('error');
    status.textContent = '日英翻訳のモデルが見つかりません。英語で入力してください。' + repairHint;
    return;
  }
  const file = referenceInput.files[0];
  if (isReference && (!file || file.size > 10 * 1024 * 1024)) {
    referenceError.textContent = file ? '10 MB以下の画像を選んでください。' : '元画像を選んでください。';
    referenceInput.focus();
    return;
  }
  let finish = null;
  if (isReference) {
    try { finish = finishSettings(); } catch (error) {
      referenceError.textContent = error.message;
      return;
    }
  }
  setBusy(true);
  status.classList.remove('error');
  status.textContent = english !== null ? '直した英訳で作り直しています…'
    : isReference ? (previewOnly ? '変換見本を作成中…' : '画像をもとに4案を生成中…')
      : '処理中… 初回はモデルを読み込みます';
  try {
    await projectReady;
    const project = activeProject();
    const request = isReference ? {prompt, image: await referenceData(file), image_name: file.name, finish}
      : {model: values.get('model'), prompt};
    if (english !== null && !previewOnly) request.english = english;
    if (project) request.project = project;
    const endpoint = isReference ? (previewOnly ? '/reference-preview' : '/generate-from-image') : '/generate';
    const response = await fetch(endpoint, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    showGeneration(data, prompt);
    if (data.history_id && activeProject() === project) await showHistory();
    if (data.history_error) projectStatus.textContent = data.history_error;
  } catch (error) {
    status.classList.add('error');
    status.textContent = error instanceof TypeError ? '接続が切れました。起動ウィンドウを確認してください。' : error.message;
  } finally {
    setBusy(false);
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  runGeneration();
});

translation.addEventListener('submit', event => {
  event.preventDefault();
  const english = translationText.value.trim();
  if (!translationSource) return;
  if (!english || JAPANESE.test(english)) {
    translationText.setCustomValidity('英語で入力してください。');
    translationText.reportValidity();
    return;
  }
  runGeneration(english);
});
translationText.addEventListener('input', () => translationText.setCustomValidity(''));
