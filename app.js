'use strict';
const form = document.querySelector('#generator');
const seedField = document.querySelector('#seed');
const seedOptions = document.querySelector('#seed-options');
const resultSeed = document.querySelector('#result-seed');
const resultOptions = document.querySelector('#result-options');
const closeness = document.querySelector('#closeness');
const closenessField = document.querySelector('#closeness-field');
const variationSource = document.querySelector('#variation-source');
const variationBack = document.querySelector('#variation-back');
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
const MODEL_LABELS = {'pixelart-50m': 'pixelart-50m', 'ubanova-16': 'UbaNova-16', get translation() { return t('app.translator'); }};
let imageEdit = false;
// null until /capabilities answers. Older servers do not report models; treat them as installed.
let installed = null;
let repairHint = '';
let currentView = null;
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
    image.alt = t('app.candidate', {number});
    node.querySelector('span').textContent = WorkshopI18n.index(number);
    link.href = url;
    link.download = `${filePrefix}-${number}.png`;
    link.setAttribute('aria-label', t('app.saveCandidate', {number}));
    return node;
  });
}

function modelName(model) {
  return model === 'ubanova-16' ? 'UbaNova-16' : 'pixelart-50m';
}

function canVary(batch) {
  return batch.model === 'pixelart-50m' && batch.size === 32;
}

function batchTiles(batch, data, prompt, prefix = `${batch.model}-${batch.seed}`) {
  const nodes = makeTiles(batch.images.map(image => 'data:image/png;base64,' + image), prefix);
  if (canVary(batch)) nodes.forEach((node, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t('app.variation');
    button.dataset.generates = '';
    button.disabled = submit.disabled;
    button.addEventListener('click', () => {
      const input = {data: batch.images[index], candidate: index + 1, parent: data.history_id};
      runVariation(data, prompt, input, closeness.value, currentView);
    });
    node.querySelector('.tile-actions').append(button);
  });
  return nodes;
}

function batchDetails(batch) {
  const vars = {size: batch.size, seconds: WorkshopI18n.decimal(batch.seconds, 2)};
  return batch.load_seconds
    ? t('app.coldTime', {...vars, loading: WorkshopI18n.decimal(batch.load_seconds, 2)})
    : t('app.time', vars);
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

function showBatches(data, prompt) {
  if (data.model === 'reference') {
    showReference(data);
    return;
  }
  const comparing = data.model === 'compare';
  const edited = data.translation_edited;
  results.className = comparing ? 'comparison' : 'tiles';
  if (!comparing) {
    results.replaceChildren(...batchTiles(data, data, prompt));
    status.textContent = t(edited ? 'app.summaryEdited' : 'app.summary',
      {model: modelName(data.model), details: batchDetails(data)});
    return;
  }
  results.replaceChildren(...data.batches.map(batch => {
    const group = resultGroup(modelName(batch.model), batchDetails(batch), batchTiles(batch, data, prompt));
    group.dataset.model = batch.model;
    return group;
  }));
  status.textContent = t(edited ? 'app.comparedEdited' : 'app.compared');
}

function finishNote(data) {
  const size = data.size || 32;
  const finish = data.finish;
  if (!finish) return t('common.dimensions', {width: size, height: size});
  const vars = {size, colors: finish.colors};
  return finish.palette ? t('finish.summaryPalette', {...vars, count: finish.palette.length}) : t('finish.summary', vars);
}

function showReference(data) {
  const note = finishNote(data);
  const groups = [
    [t('app.converted'), t('app.preserved', {note}),
      makeTiles(['data:image/png;base64,' + data.original], `original-${data.seed}`)],
  ];
  if (data.images.length) {
    groups.push([t('app.redrawn'), t('app.redrawTime', {note, seconds: WorkshopI18n.decimal(data.seconds, 1)}),
      makeTiles(data.images.map(image => 'data:image/png;base64,' + image), `reference-${data.seed}`)]);
  }
  results.className = 'reference-results';
  results.replaceChildren(...groups.map(([name, detail, items]) => resultGroup(name, detail, items)));
  status.textContent = data.images.length ? t('app.redrawResult') : t('app.convertResult', {note});
}

function referenceData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error(t('app.readError')));
    reader.readAsDataURL(file);
  });
}

function setReferenceFile(file) {
  const selection = new DataTransfer();
  selection.items.add(file);
  referenceInput.files = selection.files;
  referenceInput.dispatchEvent(new Event('change', {bubbles: true}));
}

function seedControl(seed, use) {
  const row = document.createElement('div');
  row.className = 'seed-control';
  row.append(t('app.seedValue', {seed}));
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t('app.useSeed');
  button.addEventListener('click', () => {
    use();
    seedField.value = String(seed);
    seedOptions.open = true;
    seedField.focus();
  });
  row.append(button);
  return row;
}

function selectSource(model, prompt) {
  const reference = model === 'reference';
  document.querySelector(reference ? 'input[value="reference"]' : 'input[value="text"]').checked = true;
  if (!reference) document.querySelector('input[name="model"][value="' + CSS.escape(model) + '"]').checked = true;
  promptField.value = prompt;
  syncGenerator();
}

function showGeneration(data, prompt, input = null, previous = null) {
  currentView = {data, prompt, input, previous};
  batchMode.setVisible(false);
  showBatches(data, prompt);
  applySaveScale();
  const batches = data.batches || [data];
  resultSeed.replaceChildren();
  if (data.model !== 'reference' || data.images.length) {
    resultSeed.append(seedControl(batches[0].seed, () => {
      if (seedOptions.hidden) selectSource(data.model, prompt);
    }));
  }
  closenessField.hidden = !batches.some(canVary);
  resultOptions.hidden = !resultSeed.childElementCount && closenessField.hidden;
  variationSource.hidden = !data.variation || !input;
  if (!variationSource.hidden) {
    variationSource.querySelector('img').src = 'data:image/png;base64,' + input.data;
    variationSource.querySelector('strong').textContent = input.candidate
      ? t('app.fromCandidate', {index: WorkshopI18n.index(input.candidate)}) : t('app.fromOriginal');
    variationBack.hidden = !previous && !input.parent;
    closeness.value = data.variation.closeness;
  }
  translationText.value = data.translation || '';
  translationText.setCustomValidity('');
  translation.hidden = !data.translation;
}

variationBack.addEventListener('click', async () => {
  if (submit.disabled) return;
  const {previous, input} = currentView;
  status.classList.remove('error');
  if (previous?.groups) {
    batchMode.resume();
  } else if (previous) {
    showGeneration(previous.data, previous.prompt, previous.input, previous.previous);
  } else {
    setBusy(true);
    try {
      const stored = await projectAPI.entry(input.parent);
      const parent = stored.data.result;
      const batches = parent?.batches || [parent];
      if (!batches.some(batch => batch?.images?.includes(input.data))) throw new Error(t('app.noParent'));
      restoreGeneration(stored.data, stored.id);
    } catch (error) { generationError(error); }
    finally { setBusy(false); }
  }
  document.querySelector('#results-title').focus();
});

function restoreGeneration(saved, id) {
  const data = saved.result;
  const reference = data.model === 'reference';
  data.history_id = id;
  referenceInput.value = '';
  if (reference && saved.input?.data) {
    const file = projectAPI.files([{data: saved.input.data, name: saved.input.name || 'reference.png'}])[0];
    setReferenceFile(file);
  }
  selectSource(data.model, saved.prompt || '');
  status.classList.remove('error');
  showGeneration(data, saved.prompt || '', saved.input, data.variation ? batchMode.parentOf(saved.input) : null);
}

WorkshopI18n.ready.then(() => {
  results.replaceChildren(...makeTiles(Array.from({length: 4}, (_, i) => `/sample/${i + 1}.png`), 'sample-chest'));
});

// ---- Finish options for "画像から作る"
const finishSize = document.querySelector('#finish-size');
const finishMargin = document.querySelector('#finish-margin');
const finishColors = document.querySelector('#finish-colors');
const finishPalette = document.querySelector('#finish-palette');
const finishCut = document.querySelector('#finish-cut');
const finishOutline = document.querySelector('#finish-outline');
const finishClean = document.querySelector('#finish-clean');
const finishFileField = document.querySelector('#finish-file-field');
const finishFile = document.querySelector('#finish-file');
const finishSwatches = document.querySelector('#finish-swatches');
let finishCustom = null;
WorkshopI18n.ready.then(() => {
  for (const [key, {label}] of Object.entries(PixelTools.PRESETS)) {
    finishPalette.querySelector('option[value="file"]').before(new Option(label, 'preset:' + key));
  }
});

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
  if (size - margin * 2 < 8) throw new Error(t('finish.room'));
  const palette = finishPaletteColors();
  if (finishPalette.value === 'file' && !palette) throw new Error(t('finish.choose'));
  return {
    size, margin, colors: Number(finishColors.value), palette: palette ? palette.map(PixelTools.rgbToHex) : null,
    cut: finishCut.value, outline: finishOutline.value === 'none' ? null : finishOutline.value, clean: finishClean.checked,
  };
}

// ---- Saving at a scale, as a ZIP, or as one sheet. Thumbnails and Studio always use the original dots.
const saveScale = document.querySelector('#save-scale');
const saveZip = document.querySelector('#save-zip');
const saveSheet = document.querySelector('#save-sheet');
let scaleRevision = 0;
let savingZip = false, savingSheet = false;

function scaleFactorForSave() {
  return Number(saveScale.value) || 1;
}

async function loadedImage(image) {
  if (!image.complete || !image.naturalWidth) await image.decode();
  return image;
}

async function applySaveScale(container = results) {
  const revision = container === results ? ++scaleRevision : scaleRevision;
  const factor = scaleFactorForSave();
  for (const node of container.querySelectorAll('.tile')) {
    if (revision !== scaleRevision) return;
    const image = node.querySelector('img');
    const link = node.querySelector('a[download]');
    if (factor === 1) { link.href = image.src; continue; }
    try {
      const url = PixelTools.scaled(await loadedImage(image), factor).toDataURL('image/png');
      if (revision === scaleRevision) link.href = url;
    } catch { link.href = image.src; }
  }
}
saveScale.addEventListener('change', () => applySaveScale());

function shownTiles() {
  const selector = currentView?.groups ? '.tile:has(input:checked)' : '.tile';
  return [...results.querySelectorAll(selector)].map(node => ({
    image: node.querySelector('img'), name: node.querySelector('a[download]').download,
  }));
}

function bundleName(tiles, suffix, factor) {
  const base = currentView?.groups ? 'dot-sprites' : tiles[0].name.replace(/-\d+\.png$/, '') || 'dot-sprites';
  return `${base}${factor > 1 ? '-x' + factor : ''}${suffix}`;
}

saveZip.addEventListener('click', async () => {
  if (savingZip) return;
  const tiles = shownTiles();
  if (!tiles.length) return;
  savingZip = saveZip.disabled = true;
  try {
    const factor = scaleFactorForSave();
    const filename = bundleName(tiles, '.zip', factor);
    const entries = [];
    for (const {image, name} of tiles) {
      entries.push({name, blob: await PixelTools.toBlob(PixelTools.scaled(await loadedImage(image), factor))});
    }
    PixelTools.download(await PixelTools.makeZip(entries), filename);
  } catch (error) {
    status.classList.add('error');
    status.textContent = error.message || t('save.zipError');
  } finally { savingZip = false; batchMode.updateSelection(); }
});

saveSheet.addEventListener('click', async () => {
  if (savingSheet) return;
  const tiles = shownTiles();
  if (!tiles.length) return;
  savingSheet = saveSheet.disabled = true;
  try {
    const factor = scaleFactorForSave();
    const filename = bundleName(tiles, '-sheet.png', factor);
    const images = await Promise.all(tiles.map(tile => loadedImage(tile.image)));
    const columns = images.length <= 5 ? images.length : 4;
    const sheet = PixelTools.packSheet(images, columns, factor);
    PixelTools.download(await PixelTools.toBlob(sheet), filename);
  } catch (error) {
    status.classList.add('error');
    status.textContent = error.message || t('save.sheetError');
  } finally { savingSheet = false; batchMode.updateSelection(); }
});

function modelAvailable(value) {
  if (!installed) return true;
  return value === 'compare' ? installed['pixelart-50m'] && installed['ubanova-16'] : installed[value] !== false;
}

function syncModels() {
  const batch = form.elements.mode.value === 'batch';
  const radios = [...document.querySelectorAll('input[name="model"]')];
  for (const radio of radios) {
    const available = modelAvailable(radio.value);
    radio.disabled = !available || (batch && radio.value === 'compare');
    const label = radio.closest('.model');
    label.hidden = batch && radio.value === 'compare';
    let badge = label.querySelector('.missing');
    if (!available && !badge) {
      badge = document.createElement('em');
      badge.className = 'missing';
      badge.textContent = t('app.missing');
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
  const vars = {models: missing.map(name => MODEL_LABELS[name]).join(t('common.list')), hint: repairHint};
  modelNotice.hidden = !missing.length;
  modelNotice.textContent = !missing.length ? '' : missing.length === 1 && missing[0] === 'translation'
    ? t('app.translatorMissing', vars)
    : t(missing.includes('translation') && anyTextModel ? 'app.englishAvailable' : 'app.missingModels', vars);
}

function textGenerationBlocked() {
  return !document.querySelector('input[name="model"]:checked:not(:disabled)');
}

function syncGenerator() {
  syncModels();
  const values = new FormData(form);
  const imageMode = values.get('mode') === 'reference';
  const batch = values.get('mode') === 'batch';
  const previewOnly = imageMode && !imageEdit;
  referenceFields.hidden = !imageMode;
  referenceInput.required = imageMode;
  textModels.hidden = imageMode;
  textExamples.hidden = imageMode || batch;
  document.querySelector('#batch-fields').hidden = !batch;
  document.querySelector('#batch-topics').required = batch;
  seedOptions.hidden = seedField.disabled = batch || previewOnly;
  document.querySelector('#reference-setup').hidden = !previewOnly;
  document.querySelector('#prompt-hint').hidden = previewOnly || batch;
  promptLabel.hidden = promptField.hidden = previewOnly || batch;
  promptField.required = !promptField.hidden;
  promptLabel.textContent = imageMode ? t('app.changes') : t('app.prompt');
  promptField.placeholder = imageMode ? t('app.changeHint') : t('app.promptExample');
  submit.textContent = batch ? t('app.batch') : imageMode ? (previewOnly ? t('app.convert') : t('app.redraw'))
    : (values.get('model') === 'compare' ? t('app.both') : t('app.generate'));
  if (!imageMode && textGenerationBlocked()) submit.textContent = t('app.install');
}
Promise.all([workshopCapabilities, WorkshopI18n.ready]).then(([value]) => {
  imageEdit = value.image_edit === true;
  if (value.models && typeof value.models === 'object') installed = value.models;
  repairHint = value.repair_hint ? t('app.repair') : '';
  syncGenerator();
});
form.addEventListener('change', event => {
  if (event.target.name === 'mode' || event.target.name === 'model') {
    referenceError.textContent = '';
    syncGenerator();
    if (event.target.name === 'mode' && event.target.value === 'batch') batchMode.resume();
  }
});
referenceInput.addEventListener('change', () => { referenceError.textContent = ''; });
seedField.addEventListener('invalid', () => { seedOptions.open = true; });

for (const example of document.querySelectorAll('[data-prompt]')) {
  example.addEventListener('click', () => {
    promptField.value = example.dataset.prompt;
    promptField.focus();
  });
}

function setBusy(busy) {
  submit.disabled = busy;
  translationRetry.disabled = busy;
  for (const button of document.querySelectorAll('[data-generates], #project-history button')) button.disabled = busy;
  results.setAttribute('aria-busy', String(busy));
}

function generationError(error) {
  status.classList.add('error');
  status.textContent = error instanceof TypeError ? t('app.disconnected') : error.message;
}

function requestedSeed() {
  if (!seedField.disabled && seedField.value !== '') return seedField.valueAsNumber;
}

async function requestGeneration(endpoint, request, input = null, previous = null) {
  setBusy(true);
  status.classList.remove('error');
  try {
    await projectReady;
    const project = activeProject();
    if (project) request.project = project;
    const data = await projectAPI.request(endpoint, request);
    showGeneration(data, request.prompt, input, previous);
    if (data.history_id && activeProject() === project) await showHistory();
    if (data.history_error) projectStatus.textContent = data.history_error;
  } catch (error) { generationError(error); }
  finally { setBusy(false); }
}

async function runVariation(data, prompt, input, distance, previous) {
  if (submit.disabled) return;
  if (!seedField.reportValidity()) return;
  status.textContent = t('app.varying');
  document.querySelector('#results-title').focus();
  await requestGeneration('/generate-variation', {
    prompt, english: data.translation || undefined, translation_edited: !!data.translation_edited,
    image: input.data, candidate: input.candidate, parent: input.parent, closeness: distance,
    seed: requestedSeed(),
  }, input, previous);
}

async function repeatGeneration(saved) {
  const {result, prompt, input} = saved;
  selectSource(result.model, prompt);
  seedField.value = '';
  if (result.variation) return runVariation(result, prompt, input, result.variation.closeness, null);
  status.textContent = t('app.repeating');
  await requestGeneration('/generate', {
    model: result.model, prompt, english: result.translation_edited ? result.translation : undefined,
  });
}

async function runGeneration(english = null) {
  if (submit.disabled) return;
  if (english !== null) {
    const {data, prompt, previous, input} = currentView;
    selectSource(data.model, prompt);
    if (!seedField.reportValidity()) return;
    if (data.variation) {
      return runVariation({...data, translation: english, translation_edited: true},
        prompt, input, data.variation.closeness, previous);
    }
  }
  const values = new FormData(form);
  const isReference = values.get('mode') === 'reference';
  const previewOnly = isReference && !imageEdit;
  const prompt = promptField.value.trim();
  if (!isReference && textGenerationBlocked()) {
    status.classList.add('error');
    status.textContent = modelNotice.textContent || t('app.selectModel');
    return;
  }
  if (values.get('mode') === 'batch') return batchMode.start(values.get('model'));
  if (!previewOnly && !prompt) {
    promptField.value = '';
    promptField.reportValidity();
    return;
  }
  if (!isReference && english === null && installed?.translation === false && JAPANESE.test(prompt)) {
    status.classList.add('error');
    status.textContent = t('app.englishRequired', {hint: repairHint});
    return;
  }
  const file = referenceInput.files[0];
  if (isReference && (!file || file.size > 10 * 1024 * 1024)) {
    referenceError.textContent = file ? t('error.imageSize') : t('app.chooseImage');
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
  status.classList.remove('error');
  status.textContent = english !== null ? t('app.editing')
    : isReference ? (previewOnly ? t('app.converting') : t('app.drawing'))
      : t('app.processing');
  const request = {prompt};
  if (!previewOnly) request.seed = requestedSeed();
  if (english !== null && !previewOnly) request.english = english;
  if (!isReference) {
    request.model = values.get('model');
    return requestGeneration('/generate', request);
  }
  setBusy(true);
  try {
    request.image = await referenceData(file);
  } catch (error) {
    generationError(error);
    setBusy(false);
    return;
  }
  request.image_name = file.name;
  request.finish = finish;
  return requestGeneration(previewOnly ? '/reference-preview' : '/generate-from-image', request);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  runGeneration();
});

translation.addEventListener('submit', event => {
  event.preventDefault();
  const english = translationText.value.trim();
  if (!currentView?.data?.translation) return;
  if (!english || JAPANESE.test(english)) {
    translationText.setCustomValidity(t('app.useEnglish'));
    translationText.reportValidity();
    return;
  }
  runGeneration(english);
});
translationText.addEventListener('input', () => translationText.setCustomValidity(''));
