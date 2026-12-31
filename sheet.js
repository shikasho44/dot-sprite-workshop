'use strict';

const sheetForm = document.querySelector('#sheet-form');
const sheetInput = document.querySelector('#sheet-input');
const sheetOutput = document.querySelector('#sheet-results');
const sheetSave = document.querySelector('#sheet-save');
const sheetDownload = document.querySelector('#sheet-download');
const sheetSheetButton = document.querySelector('#sheet-sheet');
const sheetScale = document.querySelector('#sheet-scale');
const sheetStatus = document.querySelector('#sheet-status');
const sheetError = document.querySelector('#sheet-error');
const sheetWarning = document.querySelector('#sheet-warning');
const sheetGrid = document.querySelector('#sheet-grid');
const sheetDetails = document.querySelector('#sheet-grid-preview');
const sheetButton = document.querySelector('#sheet-convert');
const paletteSelect = document.querySelector('#sheet-palette');
const colorsSelect = document.querySelector('#sheet-colors');
const paletteFileField = document.querySelector('#sheet-palette-file-field');
const paletteFile = document.querySelector('#sheet-palette-file');
const swatches = document.querySelector('#sheet-swatches');
const outlineSelect = document.querySelector('#sheet-outline');
const outlineCustom = document.querySelector('#sheet-outline-color');
outlineSelect.addEventListener('change', () => {
  outlineCustom.parentElement.hidden = outlineSelect.value !== 'custom';
});
const outputURLs = [];
const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
const workshopHome = document.querySelector('#workshop-home');
if (workshopHome && local) {
  workshopHome.hidden = false;
  workshopHome.href = '/';
  workshopHome.textContent = '工房に戻る';
  document.querySelector('#sheet-hosting').hidden = true;
  document.querySelector('#sheet-studio').href = '/studio/app/';
}
// The last conversion: [{name, cell, row, col, canvas}], with the grid it came from.
let converted = null;
let customPalette = null;

for (const [key, {label}] of Object.entries(PixelTools.PRESETS)) {
  paletteSelect.querySelector('option[value="file"]').before(new Option(label, 'preset:' + key));
}

function chosenPalette() {
  const value = paletteSelect.value;
  if (value.startsWith('preset:')) return PixelTools.PRESETS[value.slice(7)].colors.map(PixelTools.hexToRgb);
  if (value === 'file') return customPalette;
  return null;
}

function showSwatches() {
  const palette = chosenPalette();
  swatches.replaceChildren(...(palette || []).map(rgb => {
    const chip = document.createElement('span');
    chip.className = 'swatch';
    chip.title = PixelTools.rgbToHex(rgb);
    chip.style.background = PixelTools.rgbToHex(rgb);
    return chip;
  }));
  swatches.hidden = !palette;
}

function syncPaletteFields() {
  const value = paletteSelect.value;
  paletteFileField.hidden = value !== 'file';
  // A fixed palette decides the colors; the count applies to the automatic choices.
  colorsSelect.disabled = value !== 'own' && value !== 'shared';
  showSwatches();
}
paletteSelect.addEventListener('change', syncPaletteFields);
paletteFile.addEventListener('change', async () => {
  sheetError.textContent = '';
  customPalette = null;
  const file = paletteFile.files[0];
  if (file) {
    try { customPalette = await PixelTools.readPaletteFile(file); } catch (error) {
      sheetError.textContent = error.message;
      paletteFile.value = '';
    }
  }
  showSwatches();
});
syncPaletteFields();

function canvas(width, height) {
  return PixelTools.canvas(width, height);
}

function lineCuts(length, count, projection) {
  const cuts = [0];
  const step = length / count;
  const radius = Math.floor(step * .08);
  for (let i = 1; i < count; i++) {
    const center = Math.round(i * step);
    let cut = center;
    const score = line => projection[line - 1] + projection[line];
    for (let delta = 1; delta <= radius; delta++) {
      for (const next of [center - delta, center + delta]) {
        if (next > 0 && next < length && score(next) < score(cut)) cut = next;
      }
    }
    cuts.push(cut);
  }
  cuts.push(length);
  return cuts;
}

function analyzeSheet(context, width, height, rows, columns) {
  const {data} = context.getImageData(0, 0, width, height);
  const background = PixelTools.readBackground(data, width, height);
  const transparent = PixelTools.hasTransparency(data);
  const vertical = new Uint32Array(width);
  const horizontal = new Uint32Array(height);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      if (data[p + 3] < 105) continue;
      if (!transparent && PixelTools.colorDistance(data, p, background) < 36) continue;
      vertical[x]++;
      horizontal[y]++;
    }
  }
  const xs = lineCuts(width, columns, vertical);
  const ys = lineCuts(height, rows, horizontal);
  const crossing = (cuts, projection) => cuts.slice(1, -1).some(i => projection[i - 1] || projection[i]);
  return {xs, ys, transparent, crossing: crossing(xs, vertical) || crossing(ys, horizontal)};
}

function showGrid(source, {xs, ys}) {
  const scale = Math.min(1, 560 / Math.max(source.width, source.height));
  sheetGrid.width = Math.max(1, Math.round(source.width * scale));
  sheetGrid.height = Math.max(1, Math.round(source.height * scale));
  const context = sheetGrid.getContext('2d');
  context.drawImage(source, 0, 0, sheetGrid.width, sheetGrid.height);
  context.strokeStyle = '#d23b27';
  context.lineWidth = 1;
  context.beginPath();
  for (const x of xs.slice(1, -1)) {
    context.moveTo(x * scale, 0);
    context.lineTo(x * scale, sheetGrid.height);
  }
  for (const y of ys.slice(1, -1)) {
    context.moveTo(0, y * scale);
    context.lineTo(sheetGrid.width, y * scale);
  }
  context.stroke();
  sheetDetails.hidden = false;
  sheetDetails.open = false;
}

function clearURLs() {
  for (const url of outputURLs.splice(0)) URL.revokeObjectURL(url);
}

function scaleFactor() {
  return Number(sheetScale.value) || 1;
}

async function scaledBlob(item, factor) {
  return PixelTools.toBlob(factor === 1 ? item.canvas : PixelTools.scaled(item.canvas, factor));
}

// Links save at the chosen scale; the thumbnails always show the dots.
async function showSprites(items, size, columns) {
  clearURLs();
  sheetOutput.style.setProperty('--sheet-columns', columns);
  const factor = scaleFactor();
  const list = document.createDocumentFragment();
  for (const item of items) {
    const url = URL.createObjectURL(await scaledBlob(item, factor));
    outputURLs.push(url);
    const sprite = document.createElement('li');
    const preview = document.createElement('div');
    preview.className = 'preview';
    const image = document.createElement('img');
    image.width = size;
    image.height = size;
    image.alt = item.cell;
    image.loading = 'lazy';
    image.src = url;
    preview.append(image);
    const link = document.createElement('a');
    link.href = url;
    link.download = item.name;
    link.textContent = item.name.replace('sprite-', '').replace('.png', '');
    link.setAttribute('aria-label', item.cell + 'のPNGを保存');
    sprite.append(preview, link);
    list.append(sprite);
  }
  sheetOutput.replaceChildren(list);
}

sheetScale.addEventListener('change', async () => {
  if (!converted) return;
  sheetScale.disabled = true;
  try { await showSprites(converted.items, converted.size, converted.columns); }
  finally { sheetScale.disabled = false; }
});

sheetDownload.addEventListener('click', async () => {
  if (!converted) return;
  sheetDownload.disabled = true;
  try {
    const factor = scaleFactor();
    const entries = [];
    for (const item of converted.items) entries.push({name: item.name, blob: await scaledBlob(item, factor)});
    PixelTools.download(await PixelTools.makeZip(entries), factor === 1 ? 'dot-sprites.zip' : `dot-sprites-x${factor}.zip`);
  } finally { sheetDownload.disabled = false; }
});

// One PNG that keeps the original rows and columns; empty cells stay transparent.
sheetSheetButton.addEventListener('click', async () => {
  if (!converted) return;
  sheetSheetButton.disabled = true;
  try {
    const factor = scaleFactor();
    const cell = converted.size * factor;
    const sheet = canvas(cell * converted.columns, cell * converted.rows);
    const context = sheet.getContext('2d');
    context.imageSmoothingEnabled = false;
    for (const item of converted.items) context.drawImage(item.canvas, item.col * cell, item.row * cell, cell, cell);
    PixelTools.download(await PixelTools.toBlob(sheet), factor === 1 ? 'dot-sprite-sheet.png' : `dot-sprite-sheet-x${factor}.png`);
  } finally { sheetSheetButton.disabled = false; }
});

sheetForm.addEventListener('submit', async event => {
  event.preventDefault();
  const file = sheetInput.files[0];
  const settings = new FormData(sheetForm);
  const rows = Number(settings.get('rows')), columns = Number(settings.get('columns'));
  const outline = PixelTools.outlineColor(outlineSelect.value, outlineCustom.value), cut = settings.get('cut');
  const clean = settings.has('clean');
  const size = Number(settings.get('size')), margin = PixelTools.fitForOutline(Number(settings.get('margin')), outline);
  const resize = settings.get('resize'), paletteMode = paletteSelect.value;
  const colors = Number(colorsSelect.value);
  sheetError.textContent = '';
  sheetWarning.hidden = true;
  sheetDetails.hidden = true;
  sheetSave.hidden = true;
  converted = null;
  sheetOutput.replaceChildren();
  clearURLs();
  sheetButton.disabled = true;
  sheetOutput.setAttribute('aria-busy', 'true');
  sheetStatus.textContent = '画像を読み込み中…';
  let bitmap;
  try {
    if (!file || file.size > 10 * 1024 * 1024 || !/^(image\/(png|jpeg|webp))$/.test(file.type)) {
      throw new Error('10 MB以下のPNG・JPEG・WebPを選んでください。');
    }
    if (size - margin * 2 < 4) throw new Error('余白を減らすか、出力サイズを大きくしてください。');
    const palette = chosenPalette();
    if (paletteMode === 'file' && !palette) throw new Error('配色ファイルを選んでください。');
    try { bitmap = await createImageBitmap(file); } catch {
      throw new Error('画像を読み込めませんでした。別の画像を選んでください。');
    }
    const {width, height} = bitmap;
    if (width * height > 20_000_000 || Math.max(width, height) > 8192) throw new Error('2,000万画素以下、各辺8192px以下のシートを選んでください。');
    if (width < columns * 4 || height < rows * 4) throw new Error('1区画が4px以上になるよう、行・列を減らしてください。');
    const source = canvas(width, height);
    const context = source.getContext('2d', {willReadFrequently: true});
    context.drawImage(bitmap, 0, 0);
    const grid = analyzeSheet(context, width, height, rows, columns);
    const prepared = [], blanks = [];
    const tile = canvas(1, 1), output = canvas(size, size);
    const pad = value => String(value).padStart(2, '0');
    for (let row = 0; row < rows; row++) {
      sheetStatus.textContent = `変換中… ${row + 1}/${rows} 行`;
      for (let col = 0; col < columns; col++) {
        const x = grid.xs[col], y = grid.ys[row];
        const pixels = context.getImageData(x, y, grid.xs[col + 1] - x, grid.ys[row + 1] - y);
        if (!grid.transparent) PixelTools.cutBackground(pixels, cut);
        const cell = `${row + 1}行${col + 1}列`;
        const sourceCell = PixelTools.prepareImage(pixels, {resize, cut: 'keep'});
        const sprite = sourceCell && PixelTools.placeSprite(sourceCell, size, margin, tile, output);
        if (sprite) prepared.push({...sprite, name: `sprite-${pad(row + 1)}-${pad(col + 1)}.png`, cell, row, col});
        else blanks.push(cell);
      }
      // Let the page repaint between rows.
      await new Promise(resolve => setTimeout(resolve));
    }
    // Colors are decided after every cell is ready, so the whole sheet can share one palette.
    let usedPalette = palette;
    if (paletteMode === 'shared' && prepared.length) usedPalette = PixelTools.sharedPalette(prepared.map(item => item.image), colors);
    const items = [];
    for (const item of prepared) {
      PixelTools.finishSprite(item.image, {palette: usedPalette, colors, outline, clean});
      if (!PixelTools.contentBounds(item.image)) { blanks.push(item.cell); continue; }
      const cellCanvas = canvas(size, size);
      cellCanvas.getContext('2d').putImageData(item.image, 0, 0);
      items.push({...item, canvas: cellCanvas});
    }
    showGrid(source, grid);
    const warnings = [];
    if (grid.crossing) warnings.push('一部の切り出し線が素材にかかっている可能性があります。元画像と切り出し線を確認してください。');
    const shrunk = items.filter(item => item.shrunk);
    if (shrunk.length) {
      const largest = Math.max(...shrunk.map(item => Math.max(...item.dots)));
      const fits = [16, 24, 32, 48, 64].find(s => s > size && s - margin * 2 >= largest);
      warnings.push(`${shrunk.length}枚は元のドット（最大${largest}ドット）が出力サイズに収まらないため縮めました。` +
        (fits ? `出力サイズを${fits}にすると縮めずに済みます。` : '余白を減らすと縮める量が減ります。'));
    }
    const noGrid = items.filter(item => item.noGrid).length;
    if (noGrid) warnings.push(`${noGrid}枚は元のドットの格子が見つからなかったため、なめらかに縮めました（ドット絵風に描いた絵など）。`);
    if (warnings.length) {
      sheetWarning.hidden = false;
      sheetWarning.textContent = warnings.join(' ');
    }
    if (!items.length) throw new Error('透過ドット絵にできる区画がありませんでした。元画像と行・列を確認してください。');
    converted = {items, size, rows, columns};
    await showSprites(items, size, columns);
    sheetSave.hidden = false;
    const total = PixelTools.countColors(items.map(item => item.image));
    const periods = items.map(item => item.period).filter(period => period > 1);
    const gridNote = resize === 'grid' && periods.length
      ? ` · ${periods.length}枚で元のドット（約${(periods.reduce((a, b) => a + b, 0) / periods.length).toFixed(1)}px角）を拾いました`
      : '';
    sheetStatus.textContent = `${items.length}枚 · ${size} × ${size}px · 全体で${total}色${gridNote}` +
      (blanks.length ? ` · 空の区画 ${blanks.length}件（${blanks.join('、')}）` : '');
  } catch (error) {
    sheetError.textContent = error.message || '変換を完了できませんでした。';
    sheetStatus.textContent = '変換結果はありません。';
  } finally {
    bitmap?.close();
    sheetOutput.setAttribute('aria-busy', 'false');
    sheetButton.disabled = false;
  }
});
