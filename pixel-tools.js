'use strict';
// Shared by the workshop page and the sheet converter (also published as a browser-only page).
// Pixel functions work on {data, width, height} objects so they run without a DOM.
const PixelTools = (() => {
  const t = typeof module !== 'undefined' ? require('./i18n.js').t : globalThis.WorkshopI18n?.t || (() => '');
  const PRESETS = {
    'pico-8': {get label() { return t('palette.pico'); }, colors: [
      '#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8',
      '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa']},
    'sweetie-16': {get label() { return t('palette.sweetie'); }, colors: [
      '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179',
      '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57']},
    gameboy: {get label() { return t('palette.gameboy'); }, colors: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f']},
    mono: {get label() { return t('palette.mono'); }, colors: ['#000000', '#ffffff']},
  };
  const MAX_PALETTE = 256;

  function hexToRgb(hex) {
    const value = parseInt(hex.replace('#', ''), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }

  function rgbToHex([r, g, b]) {
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  function uniqueColors(list) {
    const seen = new Set();
    const out = [];
    for (const rgb of list) {
      const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
      if (!seen.has(key)) { seen.add(key); out.push(rgb); }
    }
    return out;
  }

  // Lospec .hex (RRGGBB per line), Paint.NET .txt (AARRGGBB, ';' comments), GIMP .gpl (R G B name).
  function parsePaletteText(text) {
    const colors = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith(';') || line.startsWith('#') && !/^#[0-9a-f]{6}$/i.test(line)) continue;
      if (/^(GIMP Palette|Name:|Columns:)/i.test(line)) continue;
      const gpl = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(\s|$)/);
      if (gpl) {
        const rgb = gpl.slice(1, 4).map(Number);
        if (rgb.every(v => v <= 255)) colors.push(rgb);
        continue;
      }
      const hex = line.match(/^#?(?:[0-9a-f]{2})?([0-9a-f]{6})$/i);
      if (hex) colors.push(hexToRgb(hex[1]));
    }
    const unique = uniqueColors(colors);
    if (unique.length < 2) throw new Error(t('palette.few'));
    if (unique.length > MAX_PALETTE) throw new Error(t('palette.limit', {max: MAX_PALETTE}));
    return unique;
  }

  function paletteFromPixels({data}) {
    const colors = [];
    for (let p = 0; p < data.length; p += 4) {
      if (data[p + 3] < 128) continue;
      colors.push([data[p], data[p + 1], data[p + 2]]);
    }
    const unique = uniqueColors(colors);
    if (unique.length < 2) throw new Error(t('palette.fewPixels'));
    if (unique.length > MAX_PALETTE) throw new Error(t('palette.imageLimit', {max: MAX_PALETTE}));
    return unique;
  }

  // Median cut over weighted colors, the same split rule the sheet converter has used since v0.4.0.
  function medianCut(entries, count) {
    // entries: [{rgb, weight}]
    function box(colors) {
      let channel = 0, span = -1;
      for (let c = 0; c < 3; c++) {
        let min = 255, max = 0;
        for (const color of colors) { min = Math.min(min, color.rgb[c]); max = Math.max(max, color.rgb[c]); }
        if (max - min > span) [channel, span] = [c, max - min];
      }
      return {colors, channel, span, weight: colors.reduce((sum, color) => sum + color.weight, 0)};
    }
    if (entries.length <= count) return entries.map(entry => ({rgb: entry.rgb, members: [entry]}));
    const boxes = [box(entries)];
    while (boxes.length < count) {
      boxes.sort((a, b) => b.span * b.weight - a.span * a.weight);
      if (boxes[0].colors.length < 2) break;
      const {colors, channel, weight} = boxes.shift();
      colors.sort((a, b) => a.rgb[channel] - b.rgb[channel]);
      let split = 0, accumulated = 0;
      while (split < colors.length - 1 && accumulated < weight / 2) accumulated += colors[split++].weight;
      boxes.push(box(colors.slice(0, split)), box(colors.slice(split)));
    }
    return boxes.map(({colors, weight}) => ({
      rgb: [0, 1, 2].map(c => Math.round(colors.reduce((total, color) => total + color.rgb[c] * color.weight, 0) / weight)),
      members: colors,
    }));
  }

  // Opaque pixels become fully opaque, the rest fully transparent. Returns color -> pixel offsets.
  function hardenAlpha({data}) {
    const byColor = new Map();
    for (let p = 0; p < data.length; p += 4) {
      if (data[p + 3] < 105) { data.fill(0, p, p + 4); continue; }
      data[p + 3] = 255;
      const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
      let entry = byColor.get(key);
      if (!entry) { entry = {rgb: [data[p], data[p + 1], data[p + 2]], weight: 0, pixels: []}; byColor.set(key, entry); }
      entry.weight++;
      entry.pixels.push(p);
    }
    return byColor;
  }

  // Each image keeps its own colors, at most `count` (the v0.4.0 behavior when count is 16).
  function reduceOwn(pixels, count) {
    const byColor = hardenAlpha(pixels);
    if (byColor.size <= count) return;
    for (const {rgb, members} of medianCut([...byColor.values()], count)) {
      for (const member of members) for (const p of member.pixels) pixels.data.set(rgb, p);
    }
  }

  // Weighted RGB distance ("redmean"), closer to how people see color than plain RGB.
  function distance(r1, g1, b1, [r2, g2, b2]) {
    const rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
  }

  function nearestColor(rgb, palette) {
    let best = palette[0], bestDistance = Infinity;
    for (const candidate of palette) {
      const d = distance(rgb[0], rgb[1], rgb[2], candidate);
      if (d < bestDistance) { bestDistance = d; best = candidate; }
    }
    return best;
  }

  function mapToPalette(pixels, palette) {
    const byColor = hardenAlpha(pixels);
    for (const {rgb, pixels: offsets} of byColor.values()) {
      const best = nearestColor(rgb, palette);
      for (const p of offsets) pixels.data.set(best, p);
    }
  }

  // One palette for many images: median cut over every opaque pixel of all of them.
  function sharedPalette(images, count) {
    const totals = new Map();
    for (const {data} of images) {
      for (let p = 0; p < data.length; p += 4) {
        if (data[p + 3] < 105) continue;
        const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
        const entry = totals.get(key);
        if (entry) entry.weight++;
        else totals.set(key, {rgb: [data[p], data[p + 1], data[p + 2]], weight: 1});
      }
    }
    return medianCut([...totals.values()], count).map(group => group.rgb);
  }

  function countColors(images) {
    const seen = new Set();
    for (const {data} of images) {
      for (let p = 0; p < data.length; p += 4) {
        if (data[p + 3]) seen.add((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]);
      }
    }
    return seen.size;
  }

  // ---- Grid restore: recover the original dots from an enlarged (possibly uneven) pixel-art image.

  function differs(data, a, b) {
    const alphaA = data[a + 3] >= 128, alphaB = data[b + 3] >= 128;
    if (alphaA !== alphaB) return true;
    if (!alphaA) return false;
    return Math.max(Math.abs(data[a] - data[b]), Math.abs(data[a + 1] - data[b + 1]), Math.abs(data[a + 2] - data[b + 2])) > 28;
  }

  // edges[i]: share of lines where a color change sits between position i-1 and i.
  function edgeProfile({data, width, height}, vertical) {
    const length = vertical ? height : width;
    const across = vertical ? width : height;
    const edges = new Float64Array(length);
    for (let i = 1; i < length; i++) {
      let count = 0;
      for (let j = 0; j < across; j++) {
        const a = vertical ? ((i - 1) * width + j) * 4 : (j * width + i - 1) * 4;
        const b = vertical ? (i * width + j) * 4 : (j * width + i) * 4;
        if (differs(data, a, b)) count++;
      }
      edges[i] = count / across;
    }
    return edges;
  }

  // Positions of clear edges. Neighbors closer than 2 px are one soft edge; keep the stronger.
  function strongEdges(edges) {
    const max = Math.max(...edges);
    const found = [];
    if (max <= 0) return found;
    for (let i = 1; i < edges.length; i++) {
      if (edges[i] < max * 0.2) continue;
      const last = found[found.length - 1];
      if (last !== undefined && i - last < 2) {
        if (edges[i] > edges[last]) found[found.length - 1] = i;
      } else found.push(i);
    }
    return found;
  }

  // Dot size. Neighboring dots of different colors leave gaps of one dot, so the smallest common
  // gap is the dot size; longer gaps should be close to multiples of it.
  function estimatePeriod(edges) {
    const strong = strongEdges(edges);
    if (strong.length < 4) return 1;
    const gaps = [];
    for (let i = 1; i < strong.length; i++) gaps.push(strong[i] - strong[i - 1]);
    const sorted = [...gaps].sort((a, b) => a - b);
    const low = sorted[Math.floor(sorted.length * 0.25)];
    const unit = sorted.filter(gap => gap >= low * 0.6 && gap <= low * 1.5);
    const period = unit.reduce((sum, gap) => sum + gap, 0) / unit.length;
    if (!(period >= 2)) return 1;
    const fits = gaps.filter(gap => {
      const ratio = gap / period;
      return ratio >= 0.6 && Math.abs(ratio - Math.round(ratio)) <= 0.35;
    }).length;
    return fits / gaps.length >= 0.6 ? period : 1;
  }

  // Cut positions by dynamic programming: cuts sit on edges where there are edges, and dots keep a
  // width near the dot size where there are none. Handles uneven widths of AI-made pixel art.
  function gridLines(edges, period) {
    const length = edges.length;
    if (period < 1.5) return Array.from({length: length + 1}, (_, i) => i);
    const lo = Math.max(1, Math.round(period * 0.6)), hi = Math.ceil(period * 1.45);
    const score = new Float64Array(length + 1).fill(-Infinity);
    const from = new Int32Array(length + 1).fill(-1);
    score[0] = 0;
    const penalty = len => 0.06 * Math.abs(len - period) / period;
    for (let i = 1; i <= length; i++) {
      const gain = i < length ? edges[i] : 0;
      for (let len = 1; len <= hi && len <= i; len++) {
        const j = i - len;
        // Only the first and last dot may be cut short by the crop.
        if (len < lo && j !== 0 && i !== length) continue;
        if (score[j] === -Infinity) continue;
        const value = score[j] + gain - penalty(len);
        if (value > score[i]) { score[i] = value; from[i] = j; }
      }
    }
    const lines = [];
    for (let i = length; i > 0; i = from[i]) lines.push(i);
    lines.push(0);
    lines.reverse();
    // Drop slivers at both ends, which would sample only the outline's soft edge.
    if (lines.length > 2 && lines[1] - lines[0] < period * 0.5) lines.splice(1, 1);
    if (lines.length > 2 && lines[lines.length - 1] - lines[lines.length - 2] < period * 0.5) lines.splice(lines.length - 2, 1);
    return lines;
  }

  // Majority color of the cell center; averaging inside the winning group removes slight noise.
  function sampleCell({data, width}, x0, x1, y0, y1) {
    const insetX = Math.floor((x1 - x0) * 0.2), insetY = Math.floor((y1 - y0) * 0.2);
    const ax = x0 + insetX, bx = Math.max(ax + 1, x1 - insetX);
    const ay = y0 + insetY, by = Math.max(ay + 1, y1 - insetY);
    const groups = new Map();
    let transparent = 0, total = 0;
    for (let y = ay; y < by; y++) {
      for (let x = ax; x < bx; x++) {
        const p = (y * width + x) * 4;
        total++;
        if (data[p + 3] < 128) { transparent++; continue; }
        const key = ((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4);
        let group = groups.get(key);
        if (!group) { group = {n: 0, r: 0, g: 0, b: 0}; groups.set(key, group); }
        group.n++; group.r += data[p]; group.g += data[p + 1]; group.b += data[p + 2];
      }
    }
    if (transparent * 2 >= total) return [0, 0, 0, 0];
    let best = null;
    for (const group of groups.values()) if (!best || group.n > best.n) best = group;
    return [Math.round(best.r / best.n), Math.round(best.g / best.n), Math.round(best.b / best.n), 255];
  }

  function restoreGrid(pixels) {
    const px = estimatePeriod(edgeProfile(pixels, false));
    const py = estimatePeriod(edgeProfile(pixels, true));
    let period = Math.max(px, py);
    // Dots are square; trust one axis when the other found nothing or something far off.
    if (px > 1 && py > 1 && Math.abs(px - py) / Math.max(px, py) < 0.2) period = (px + py) / 2;
    if (period < 1.5) return {pixels, period: 1};
    const xs = gridLines(edgeProfile(pixels, false), period);
    const ys = gridLines(edgeProfile(pixels, true), period);
    const width = xs.length - 1, height = ys.length - 1;
    const data = new Uint8ClampedArray(width * height * 4);
    // How many source pixels match the dot they fall in. Real (even uneven) pixel art is close to 1;
    // a soft illustration in a pixel style is not, and should be scaled smoothly instead.
    let matched = 0, opaque = 0;
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const dot = sampleCell(pixels, xs[i], xs[i + 1], ys[j], ys[j + 1]);
        data.set(dot, (j * width + i) * 4);
        for (let y = ys[j]; y < ys[j + 1]; y++) {
          for (let x = xs[i]; x < xs[i + 1]; x++) {
            const p = (y * pixels.width + x) * 4;
            const solid = pixels.data[p + 3] >= 128;
            if (!solid && !dot[3]) continue;
            opaque++;
            if (solid && dot[3] && Math.max(Math.abs(pixels.data[p] - dot[0]), Math.abs(pixels.data[p + 1] - dot[1]),
              Math.abs(pixels.data[p + 2] - dot[2])) <= 40) matched++;
          }
        }
      }
    }
    const agreement = opaque ? matched / opaque : 0;
    // A soft image gets cut into near-1px "dots" that match trivially; real dots shrink by about the
    // dot size. Both must hold.
    const shrink = (pixels.width / width + pixels.height / height) / 2;
    if (agreement < GRID_AGREEMENT || shrink < period * GRID_SHRINK) {
      return {pixels, period: 1, agreement, shrink, rejectedPeriod: period};
    }
    return {pixels: {data, width, height}, period, agreement, shrink};
  }
  const GRID_AGREEMENT = 0.92;
  const GRID_SHRINK = 0.8;

  // Nearest-neighbor resize of a {data,width,height} image.
  function resizeNearest(source, width, height) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width));
        const s = (sy * source.width + sx) * 4, d = (y * width + x) * 4;
        data[d] = source.data[s]; data[d + 1] = source.data[s + 1]; data[d + 2] = source.data[s + 2]; data[d + 3] = source.data[s + 3];
      }
    }
    return {data, width, height};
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

  // Enclosed background (a bow, a key ring) has a crisp outline. A white belly or a ghost fades into
  // its own shading, so many pixels just outside the area are still close to the background color.
  const CORE = 0, FRINGE = 1, SOFT = 2, HARD = 3, AREA = 4;
  function hasCrispEdge(queue, end, marks, {width, height}) {
    const reach = 1 + 2 * Math.max(1, Math.round(Math.min(width, height) / 150));
    let left = width, right = 0, top = height, bottom = 0;
    for (let i = 0; i < end; i++) {
      const p = queue[i], x = p % width, y = Math.floor(p / width);
      marks[p] = AREA;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    // Eight-neighbor rings are square windows. Slide two windows to skip the antialiasing ring.
    const padding = 2 * reach + 1;
    const span = right - left + 1;
    const maxRing = (span + 2 * reach) * (bottom - top + 1 + 2 * reach) - end;
    const outer = new Int32Array(span + 2 * padding), inner = new Int32Array(outer.length);
    function update(columns, y, sign) {
      if (y < top || y > bottom) return;
      const row = y * width + left;
      for (let x = 0; x < span; x++) columns[padding + x] += sign * (marks[row + x] === AREA);
    }
    let total = 0, soft = 0;
    for (let y = top - reach; y <= Math.min(height - 1, bottom + reach); y++) {
      update(outer, y + reach, 1);
      update(outer, y - reach - 1, -1);
      update(inner, y + 1, 1);
      update(inner, y - 2, -1);
      if (y < 0) continue;
      let near = 0, far = 0;
      for (let x = left - reach; x <= Math.min(width - 1, right + reach); x++) {
        const i = padding + x - left;
        far += outer[i + reach] - outer[i - reach - 1];
        near += inner[i + 1] - inner[i - 2];
        if (x < 0 || near || !far) continue;
        total++;
        if (marks[y * width + x] <= SOFT) soft++;
      }
      // Even the largest possible ring cannot dilute this much shading.
      if (soft * 5 >= maxRing) break;
    }
    for (let i = 0; i < end; i++) marks[queue[i]] = SOFT;
    return !total || soft / total < 0.2;
  }

  // holes: 'auto' removes enclosed areas with a crisp edge, 'all' every one, 'none' keeps them.
  function cutBackground(pixels, holes = 'auto') {
    const {data, width, height} = pixels;
    const background = readBackground(data, width, height);
    const count = width * height;
    const candidates = new Uint8Array(count);
    const queue = new Int32Array(count);
    for (let p = 0; p < count; p++) {
      const difference = colorDistance(data, 4 * p, background);
      candidates[p] = difference <= 8 ? CORE : difference <= 32 ? FRINGE : difference < 60 ? SOFT : HARD;
    }

    function flood(start, outer) {
      const limit = outer ? FRINGE : CORE;
      let end = 0;
      function addRun(p) {
        if (candidates[p] > limit) return;
        const row = p - p % width;
        while (p > row && candidates[p - 1] <= limit) p--;
        while (p < row + width && candidates[p] <= limit) {
          // Visited background still counts as soft around another hole.
          candidates[p] = SOFT;
          queue[end++] = p++;
        }
      }
      addRun(start);
      for (let i = 0; i < end; i++) {
        const p = queue[i];
        if (p >= width) addRun(p - width);
        if (p < count - width) addRun(p + width);
      }
      if (outer || (end >= Math.max(12, Math.floor(count / 450)) &&
          (holes === 'all' || hasCrispEdge(queue, end, candidates, pixels)))) {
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
    if (holes === 'none') return;
    for (let p = 0; p < count; p++) {
      if (candidates[p] === CORE) flood(p, false);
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

  function cropPixels({data, width}, [left, top, w, h]) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) out.set(data.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4), y * w * 4);
    return {data: out, width: w, height: h};
  }

  function colorCount({data}) {
    const seen = new Set();
    for (let p = 0; p < data.length && seen.size <= 64; p += 4) {
      if (data[p + 3] >= 128) seen.add((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]);
    }
    return seen.size;
  }

  function smoothSprite(source, tile, output, size, margin) {
    const {pixels, bounds} = source;
    const [, , w, h] = bounds;
    const context = output.getContext('2d', {willReadFrequently: true});
    // The sheet reuses one scratch canvas. Single-image previews reuse one upload.
    if (!tile && source.tile) tile = source.tile;
    else {
      if (!tile) source.tile = tile = canvas(1, 1);
      tile.width = pixels.width;
      tile.height = pixels.height;
      const input = pixels instanceof ImageData ? pixels : new ImageData(pixels.data, pixels.width, pixels.height);
      tile.getContext('2d').putImageData(input, 0, 0);
    }
    context.clearRect(0, 0, size, size);
    const scale = (size - margin * 2) / Math.max(w, h);
    const outWidth = Math.max(1, Math.round(w * scale));
    const outHeight = Math.max(1, Math.round(h * scale));
    context.imageSmoothingQuality = 'high';
    context.drawImage(tile, ...bounds, Math.floor((size - outWidth) / 2), Math.floor((size - outHeight) / 2), outWidth, outHeight);
    return {image: context.getImageData(0, 0, size, size)};
  }

  function hasTransparency(data) {
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 48) return true;
    }
    return false;
  }

  // A single cutout and grid search serve all preview sizes.
  function prepareImage(input, {cut = 'auto', resize = 'smooth'} = {}) {
    let pixels = input;
    if (cut !== 'keep' && !hasTransparency(input.data)) {
      pixels = {width: input.width, height: input.height, data: input.data.slice()};
      cutBackground(pixels, cut);
    }
    const bounds = contentBounds(pixels);
    if (!bounds) return null;
    if (resize !== 'grid') return {pixels, bounds};
    const {pixels: dots, period} = restoreGrid(cropPixels(pixels, bounds));
    return {pixels, bounds, dots, period};
  }

  function placeSprite(source, size, margin, tile, output) {
    const {dots, period} = source;
    const room = size - margin * 2;
    if (!dots || (period === 1 && (Math.max(dots.width, dots.height) > room || colorCount(dots) > 64))) {
      const sprite = smoothSprite(source, tile, output || canvas(size, size), size, margin);
      return {...sprite, noGrid: Boolean(dots)};
    }
    const largest = Math.max(dots.width, dots.height);
    const factor = Math.floor(room / largest);
    let placed;
    if (factor >= 1) placed = resizeNearest(dots, dots.width * factor, dots.height * factor);
    else {
      const scale = room / largest;
      placed = resizeNearest(dots, Math.max(1, Math.round(dots.width * scale)), Math.max(1, Math.round(dots.height * scale)));
    }
    const image = typeof ImageData === 'undefined'
      ? {width: size, height: size, data: new Uint8ClampedArray(size * size * 4)}
      : new ImageData(size, size);
    const left = Math.floor((size - placed.width) / 2), top = Math.floor((size - placed.height) / 2);
    for (let y = 0; y < placed.height; y++) {
      image.data.set(placed.data.subarray(y * placed.width * 4, (y + 1) * placed.width * 4), ((top + y) * size + left) * 4);
    }
    return {image, period, dots: [dots.width, dots.height], shrunk: factor < 1};
  }

  function outlineColor(value, custom) {
    if (value === 'none') return null;
    return hexToRgb(value === 'custom' ? custom : value);
  }

  function fitForOutline(margin, outline = true) {
    return outline ? Math.max(1, margin) : margin;
  }

  function neighbors(index, width, height, corners, visit) {
    const x = index % width, y = Math.floor(index / width);
    for (let dy = -1; dy <= 1; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= width || (!dx && !dy) || (!corners && dx && dy)) continue;
        visit(index + dy * width + dx);
      }
    }
  }

  function addOutline(pixels, rgb, {corners = false} = {}) {
    const {width, height, data} = pixels;
    const original = data.slice();
    for (let i = 0; i < width * height; i++) {
      if (!original[i * 4 + 3]) continue;
      neighbors(i, width, height, corners, j => {
        if (original[j * 4 + 3]) return;
        data.set(rgb, j * 4);
        data[j * 4 + 3] = 255;
      });
    }
    return pixels;
  }

  function removeSpecks(pixels, maxSize = 1) {
    const {width, height, data} = pixels;
    const seen = new Uint8Array(width * height);
    const queue = [];
    function add(i) {
      if (seen[i] || !data[i * 4 + 3]) return;
      seen[i] = 1;
      queue.push(i);
    }
    for (let i = 0; i < seen.length; i++) {
      if (seen[i] || !data[i * 4 + 3]) continue;
      queue.length = 0;
      add(i);
      // Diagonal strokes belong to the same sprite.
      for (let k = 0; k < queue.length; k++) neighbors(queue[k], width, height, true, add);
      if (queue.length <= maxSize) for (const j of queue) data.fill(0, j * 4, j * 4 + 4);
    }
    return pixels;
  }

  function cleanDots(pixels) {
    const {width, height, data} = pixels;
    const original = data.slice();
    const key = i => (original[i * 4] << 16) | (original[i * 4 + 1] << 8) | original[i * 4 + 2];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (!original[i * 4 + 3]) continue;
        const counts = new Map();
        let isolated = true, majority;
        neighbors(i, width, height, true, j => {
          if (!original[j * 4 + 3] || key(j) === key(i)) isolated = false;
          const color = key(j);
          const count = (counts.get(color) || 0) + 1;
          counts.set(color, count);
          if (count >= 5) majority = j;
        });
        if (isolated && majority !== undefined) data.set(original.subarray(majority * 4, majority * 4 + 3), i * 4);
      }
    }
    return pixels;
  }

  function finishSprite(image, {colors = 16, palette, outline, clean, smoothDots}) {
    if (palette) mapToPalette(image, palette);
    else reduceOwn(image, colors);
    if (clean) removeSpecks(image);
    if (smoothDots) cleanDots(image);
    if (outline) addOutline(image, palette ? nearestColor(outline, palette) : outline);
  }

  function convertPrepared(source, options = {}) {
    if (!source) return null;
    const {size = 32, margin = 2, outline = null} = options;
    const inset = fitForOutline(margin, outline);
    const sprite = placeSprite(source, size, inset);
    finishSprite(sprite.image, options);
    const colors = sharedPalette([sprite.image], Infinity);
    const shrunk = sprite.shrunk ?? (Math.max(source.bounds[2], source.bounds[3]) > size - inset * 2);
    return {...sprite, gridFound: sprite.period > 1, shrunk, colors};
  }

  function convertImage(pixels, options = {}) {
    return convertPrepared(prepareImage(pixels, options), options);
  }

  // ---- ZIP (stored; PNGs are already compressed)

  const crcTable = Uint32Array.from({length: 256}, (_, index) => {
    for (let bit = 0; bit < 8; bit++) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0);
    return index;
  });

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
  }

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

  // ---- Canvas helpers (browser only)

  function canvas(width, height) {
    const element = document.createElement('canvas');
    element.width = width;
    element.height = height;
    return element;
  }

  // Scale any drawable (image, bitmap, canvas) by an integer without smoothing.
  function scaled(source, factor) {
    const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
    const out = canvas(width * factor, height * factor);
    const context = out.getContext('2d');
    context.imageSmoothingEnabled = false;
    context.drawImage(source, 0, 0, out.width, out.height);
    return out;
  }

  function toBlob(element) {
    return new Promise((resolve, reject) => element.toBlob(blob => blob ? resolve(blob) : reject(new Error(t('save.pngError'))), 'image/png'));
  }

  // All images on one transparent sheet, each centered in a cell as large as the biggest one.
  function packSheet(sources, columns, factor) {
    const sizes = sources.map(source => [source.naturalWidth || source.width, source.naturalHeight || source.height]);
    const cellW = Math.max(...sizes.map(size => size[0])) * factor;
    const cellH = Math.max(...sizes.map(size => size[1])) * factor;
    const cols = Math.max(1, Math.min(columns, sources.length));
    const rows = Math.ceil(sources.length / cols);
    const out = canvas(cellW * cols, cellH * rows);
    const context = out.getContext('2d');
    context.imageSmoothingEnabled = false;
    sources.forEach((source, index) => {
      const [w, h] = sizes[index].map(value => value * factor);
      const x = (index % cols) * cellW + Math.floor((cellW - w) / 2);
      const y = Math.floor(index / cols) * cellH + Math.floor((cellH - h) / 2);
      context.drawImage(source, x, y, w, h);
    });
    return out;
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function readPaletteFile(file) {
    if (file.size > 1024 * 1024) throw new Error(t('palette.size'));
    if (/\.png$/i.test(file.name) || file.type === 'image/png') {
      const bitmap = await createImageBitmap(file);
      try {
        if (bitmap.width * bitmap.height > 65536) throw new Error(t('palette.pixels'));
        const element = canvas(bitmap.width, bitmap.height);
        const context = element.getContext('2d', {willReadFrequently: true});
        context.drawImage(bitmap, 0, 0);
        return paletteFromPixels(context.getImageData(0, 0, bitmap.width, bitmap.height));
      } finally { bitmap.close(); }
    }
    return parsePaletteText(await file.text());
  }

  return {
    PRESETS, hexToRgb, rgbToHex, parsePaletteText, paletteFromPixels, readPaletteFile,
    readBackground, colorDistance, hasTransparency, cutBackground, contentBounds, cropPixels,
    prepareImage, placeSprite, finishSprite, convertImage, convertPrepared,
    outlineColor, fitForOutline, addOutline, removeSpecks, cleanDots,
    reduceOwn, mapToPalette, sharedPalette, countColors, restoreGrid, resizeNearest,
    crc32, makeZip, canvas, scaled, toBlob, packSheet, download,
  };
})();
if (typeof module !== 'undefined') module.exports = PixelTools;
