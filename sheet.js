'use strict';

const sheetForm = document.querySelector('#sheet-form');
const sheetInput = document.querySelector('#sheet-input');
const sheetOutput = document.querySelector('#sheet-results');
const sheetDownload = document.querySelector('#sheet-download');
const sheetStatus = document.querySelector('#sheet-status');
const sheetError = document.querySelector('#sheet-error');
const sheetWarning = document.querySelector('#sheet-warning');
const sheetGrid = document.querySelector('#sheet-grid');
const sheetDetails = document.querySelector('#sheet-grid-preview');
const sheetButton = document.querySelector('#sheet-convert');
const outputURLs = [];
const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
const workshopHome = document.querySelector('#workshop-home');
workshopHome.hidden = false;
if (local) {
  workshopHome.href = '/';
  workshopHome.textContent = '工房に戻る';
  document.querySelector('#sheet-hosting').hidden = true;
  document.querySelector('#sheet-studio').href = '/studio/app/';
}

function canvas(width, height) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

function readBackground(data, width, height) {
  const channels = [[], [], []];
  for (let i = 0; i < 64; i++) {
    const x = Math.floor(i * (width - 1) / 63);
    const y = Math.floor(i * (height - 1) / 63);
    for (const index of [x, (height - 1) * width + x, y * width, y * width + width - 1]) {
      if (data[index * 4 + 3] < 245) continue;
      channels.forEach((channel, c) => channel.push(data[index * 4 + c]));
    }
  }
  return channels.map(channel => channel.sort((a, b) => a - b)[Math.floor(channel.length / 2)] ?? 255);
}

function colorDistance(data, p, [r, g, b]) {
  return Math.max(Math.abs(data[p] - r), Math.abs(data[p + 1] - g), Math.abs(data[p + 2] - b));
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
  const background = readBackground(data, width, height);
  let transparent = false;
  for (let p = 3; p < data.length; p += 4) {
    if (data[p] < 48) { transparent = true; break; }
  }
  const vertical = new Uint32Array(width);
  const horizontal = new Uint32Array(height);
  const [r, g, b] = background;
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      if (data[p + 3] < 105) continue;
      if (!transparent && Math.max(Math.abs(data[p] - r), Math.abs(data[p + 1] - g), Math.abs(data[p + 2] - b)) < 36) continue;
      vertical[x]++;
      horizontal[y]++;
    }
  }
  const xs = lineCuts(width, columns, vertical);
  const ys = lineCuts(height, rows, horizontal);
  const crossing = (cuts, projection) => cuts.slice(1, -1).some(i => projection[i - 1] || projection[i]);
  return {xs, ys, transparent, crossing: crossing(xs, vertical) || crossing(ys, horizontal)};
}

function cutBackground(pixels) {
  const {data, width, height} = pixels;
  const background = readBackground(data, width, height);
  const count = width * height;
  const candidates = new Uint8Array(count);
  const queue = new Int32Array(count);
  for (let p = 0; p < count; p++) {
    if (colorDistance(data, 4 * p, background) <= 32) candidates[p] = 1;
  }

  function flood(start, outer) {
    let end = 0;
    function add(p) {
      if (candidates[p] !== 1) return;
      if (!outer && colorDistance(data, p * 4, background) > 8) return;
      candidates[p] = 2;
      queue[end++] = p;
    }
    add(start);
    for (let i = 0; i < end; i++) {
      const p = queue[i], x = p % width;
      if (x) add(p - 1);
      if (x < width - 1) add(p + 1);
      if (p >= width) add(p - width);
      if (p < count - width) add(p + width);
    }
    if (outer || end >= Math.max(12, Math.floor(count / 450))) {
      for (let i = 0; i < end; i++) data[queue[i] * 4 + 3] = 0;
    }
  }
  for (let x = 0; x < width; x++) {
    flood(x, true);
    flood(count - width + x, true);
  }
  for (let y = 1; y < height - 1; y++) {
    flood(y * width, true);
    flood(y * width + width - 1, true);
  }
  for (let p = 0; p < count; p++) {
    if (candidates[p] === 1) flood(p, false);
  }
}

function contentBounds({data, width, height}) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0, p = 3; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      if (data[p] < 85) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return right < left ? null : [left, top, right + 1 - left, bottom + 1 - top];
}

function reducePalette({data}) {
  const byColor = new Map();
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] < 105) {
      data.fill(0, p, p + 4);
      continue;
    }
    data[p + 3] = 255;
    const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
    if (!byColor.has(key)) byColor.set(key, {rgb: [data[p], data[p + 1], data[p + 2]], pixels: []});
    byColor.get(key).pixels.push(p);
  }
  if (byColor.size <= 16) return;
  function box(colors) {
    let channel = 0, span = -1;
    for (let c = 0; c < 3; c++) {
      const values = colors.map(color => color.rgb[c]);
      const range = Math.max(...values) - Math.min(...values);
      if (range > span) [channel, span] = [c, range];
    }
    return {colors, channel, span, count: colors.reduce((sum, color) => sum + color.pixels.length, 0)};
  }
  const boxes = [box([...byColor.values()])];
  while (boxes.length < 16) {
    boxes.sort((a, b) => b.span * b.count - a.span * a.count);
    const {colors, channel, count} = boxes.shift();
    colors.sort((a, b) => a.rgb[channel] - b.rgb[channel]);
    let split = 0, accumulated = 0;
    while (split < colors.length - 1 && accumulated < count / 2) accumulated += colors[split++].pixels.length;
    boxes.push(box(colors.slice(0, split)), box(colors.slice(split)));
  }
  for (const {colors, count} of boxes) {
    const rgb = [0, 1, 2].map(c => Math.round(colors.reduce((total, color) => total + color.rgb[c] * color.pixels.length, 0) / count));
    for (const {pixels} of colors) {
      for (const p of pixels) data.set(rgb, p);
    }
  }
}

async function makeSprite(pixels, tile, output, size, margin) {
  const bounds = contentBounds(pixels);
  if (!bounds) return null;
  const [, , w, h] = bounds;
  const context = output.getContext('2d', {willReadFrequently: true});
  tile.width = pixels.width;
  tile.height = pixels.height;
  tile.getContext('2d').putImageData(pixels, 0, 0);
  context.clearRect(0, 0, size, size);
  const scale = (size - margin * 2) / Math.max(w, h);
  const outWidth = Math.max(1, Math.round(w * scale));
  const outHeight = Math.max(1, Math.round(h * scale));
  context.imageSmoothingQuality = 'high';
  context.drawImage(tile, ...bounds, Math.floor((size - outWidth) / 2), Math.floor((size - outHeight) / 2), outWidth, outHeight);
  const reduced = context.getImageData(0, 0, size, size);
  reducePalette(reduced);
  if (!contentBounds(reduced)) return null;
  context.putImageData(reduced, 0, 0);
  return new Promise(resolve => output.toBlob(resolve, 'image/png'));
}

const crcTable = Uint32Array.from({length: 256}, (_, index) => {
  for (let bit = 0; bit < 8; bit++) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0);
  return index;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

// PNGs are already compressed. Store each as-is using the standard ZIP32 headers.
async function makeZip(entries) {
  const encoder = new TextEncoder();
  const members = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const {name, blob} of entries) {
    const label = encoder.encode(name);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const crc = crc32(bytes);
    const localHeader = new DataView(new ArrayBuffer(30 + label.length));
    const centralHeader = new DataView(new ArrayBuffer(46 + label.length));
    localHeader.setUint32(0, 0x04034b50, true);
    centralHeader.setUint32(0, 0x02014b50, true);
    centralHeader.setUint16(4, 20, true);
    for (const [view, delta] of [[localHeader, 0], [centralHeader, 2]]) {
      view.setUint16(4 + delta, 20, true);
      view.setUint16(12 + delta, 33, true);
      view.setUint32(14 + delta, crc, true);
      view.setUint32(18 + delta, bytes.length, true);
      view.setUint32(22 + delta, bytes.length, true);
      view.setUint16(26 + delta, label.length, true);
    }
    new Uint8Array(localHeader.buffer).set(label, 30);
    new Uint8Array(centralHeader.buffer).set(label, 46);
    centralHeader.setUint32(42, offset, true);
    members.push(localHeader.buffer, bytes);
    directory.push(centralHeader.buffer);
    offset += localHeader.byteLength + bytes.length;
    directorySize += centralHeader.byteLength;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...members, ...directory, end.buffer], {type: 'application/zip'});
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

function showSprites(entries, size, columns) {
  sheetOutput.style.setProperty('--sheet-columns', columns);
  const list = document.createDocumentFragment();
  for (const {name, blob, cell} of entries) {
    const url = URL.createObjectURL(blob);
    outputURLs.push(url);
    const sprite = document.createElement('li');
    const preview = document.createElement('div');
    preview.className = 'preview';
    const image = document.createElement('img');
    image.width = size;
    image.height = size;
    image.alt = cell;
    image.loading = 'lazy';
    image.src = url;
    preview.append(image);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.textContent = name.replace('sprite-', '').replace('.png', '');
    link.setAttribute('aria-label', cell + 'のPNGを保存');
    sprite.append(preview, link);
    list.append(sprite);
  }
  sheetOutput.replaceChildren(list);
}

sheetForm.addEventListener('submit', async event => {
  event.preventDefault();
  const file = sheetInput.files[0];
  const settings = new FormData(sheetForm);
  const rows = Number(settings.get('rows')), columns = Number(settings.get('columns'));
  const size = Number(settings.get('size')), margin = Number(settings.get('margin'));
  sheetError.textContent = '';
  sheetWarning.hidden = true;
  sheetDetails.hidden = true;
  sheetDownload.hidden = true;
  sheetOutput.replaceChildren();
  for (const url of outputURLs.splice(0)) URL.revokeObjectURL(url);
  sheetButton.disabled = true;
  sheetOutput.setAttribute('aria-busy', 'true');
  sheetStatus.textContent = '画像を読み込み中…';
  let bitmap;
  try {
    if (!file || file.size > 10 * 1024 * 1024 || !/^(image\/(png|jpeg|webp))$/.test(file.type)) {
      throw new Error('10 MB以下のPNG・JPEG・WebPを選んでください。');
    }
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
    const entries = [], blanks = [];
    const tile = canvas(1, 1), output = canvas(size, size);
    const pad = value => String(value).padStart(2, '0');
    for (let row = 0; row < rows; row++) {
      sheetStatus.textContent = `変換中… ${row + 1}/${rows} 行`;
      for (let col = 0; col < columns; col++) {
        const x = grid.xs[col], y = grid.ys[row];
        const pixels = context.getImageData(x, y, grid.xs[col + 1] - x, grid.ys[row + 1] - y);
        if (!grid.transparent) cutBackground(pixels);
        const cell = `${row + 1}行${col + 1}列`;
        const blob = await makeSprite(pixels, tile, output, size, margin);
        if (blob) entries.push({name: `sprite-${pad(row + 1)}-${pad(col + 1)}.png`, blob, cell});
        else blanks.push(cell);
      }
    }
    showGrid(source, grid);
    if (grid.crossing) {
      sheetWarning.hidden = false;
      sheetWarning.textContent = '一部の切り出し線が素材にかかっている可能性があります。元画像と切り出し線を確認してください。';
    }
    if (!entries.length) throw new Error('透過ドット絵にできる区画がありませんでした。元画像と行・列を確認してください。');
    const zipURL = URL.createObjectURL(await makeZip(entries));
    outputURLs.push(zipURL);
    sheetDownload.href = zipURL;
    sheetDownload.hidden = false;
    showSprites(entries, size, columns);
    sheetStatus.textContent = `${entries.length}枚 · ${size} × ${size}px` + (blanks.length ? ` · 空の区画 ${blanks.length}件（${blanks.join('、')}）` : '');
  } catch (error) {
    sheetError.textContent = error.message || '変換を完了できませんでした。';
    sheetStatus.textContent = '変換結果はありません。';
  } finally {
    bitmap?.close();
    sheetOutput.setAttribute('aria-busy', 'false');
    sheetButton.disabled = false;
  }
});
