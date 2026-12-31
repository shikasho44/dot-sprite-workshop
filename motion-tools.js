'use strict';
const MotionTools = (() => {
  const t = typeof module !== 'undefined' ? require('./i18n.js').t : globalThis.WorkshopI18n?.t || (() => '');
  const pixels = typeof module !== 'undefined' ? require('./pixel-tools.js') : PixelTools;
  const EFFECTS = {
    get ripple() { return t('motion.ripple'); },
    get fire() { return t('motion.fire'); },
    get wind() { return t('motion.wind'); },
    get float() { return t('motion.float'); },
    get sparkle() { return t('motion.sparkle'); },
    get glow() { return t('motion.glow'); },
    get breathe() { return t('motion.breathe'); },
    get shake() { return t('motion.shake'); },
  };
  const amplitudes = {weak: .65, normal: 1, strong: 1.5};
  const counts = [4, 6, 8, 10, 12, 16, 24];

  function flood(candidates, width, start) {
    const queue = [start];
    candidates[start] = 0;
    function visit(i) {
      if (!candidates[i]) return;
      candidates[i] = 0;
      queue.push(i);
    }
    for (let j = 0; j < queue.length; j++) {
      const i = queue[j];
      if (i % width) visit(i - 1);
      if (i % width < width - 1) visit(i + 1);
      visit(i - width);
      visit(i + width);
    }
    return queue;
  }

  function selectSimilar({data, width, height}, x, y, {tolerance = 24, contiguous = true} = {}) {
    const mask = new Uint8Array(width * height);
    const start = y * width + x, p = start * 4;
    if (x < 0 || x >= width || y < 0 || y >= height || !data[p + 3]) return mask;
    for (let i = 0; i < mask.length; i++) {
      const q = 4 * i;
      if (data[q + 3] && Math.max(Math.abs(data[q] - data[p]), Math.abs(data[q + 1] - data[p + 1]),
        Math.abs(data[q + 2] - data[p + 2])) <= tolerance) mask[i] = 1;
    }
    if (contiguous) {
      const connected = flood(mask, width, start);
      mask.fill(0);
      for (const i of connected) mask[i] = 1;
    }
    return mask;
  }

  function growMask(mask, width, height, px, vertical = px) {
    const grown = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % width, y = Math.floor(i / width);
      for (let row = Math.max(0, y - vertical); row <= Math.min(height - 1, y + vertical); row++) {
        grown.fill(1, row * width + Math.max(0, x - px), row * width + Math.min(width, x + px + 1));
      }
    }
    return grown;
  }

  function suggestMask({data, width, height}, effect, strength = 'normal') {
    const mask = new Uint8Array(width * height);
    let top = height, bottom = -1;
    for (let i = 0; i < mask.length; i++) {
      const p = i * 4;
      if (!data[p + 3]) continue;
      const r = data[p], g = data[p + 1], b = data[p + 2], y = Math.floor(i / width);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (effect === 'ripple') mask[i] = b - r > 40 && b >= g - 8;
      else if (effect === 'fire') mask[i] = r >= 150 && r - b > 54 && r >= g - 8 && g >= b - 16;
      else if (effect === 'sparkle' || effect === 'glow') mask[i] = .3 * r + .6 * g + .1 * b >= 170;
      else mask[i] = 1;
    }
    if (effect === 'wind') mask.fill(0, width * (top + Math.ceil((bottom - top + 1) * .6)));
    if (effect === 'fire') {
      let largest = [];
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const group = flood(mask, width, i);
        if (group.length > largest.length) largest = group;
      }
      for (const i of largest) mask[i] = 1;
    }
    if (['sparkle', 'glow'].includes(effect)) return mask;
    const margin = Math.round(2.1 * amplitudes[strength]);
    const horizontal = ['float', 'breathe'].includes(effect) ? 0 : margin;
    const vertical = ['wind', 'shake'].includes(effect) ? 0 : margin;
    const grown = growMask(mask, width, height, horizontal, vertical);
    for (let i = 0; i < mask.length; i++) {
      if (!data[i * 4 + 3] && grown[i]) mask[i] = 1;
    }
    return mask;
  }

  // Match Python's ties to even, including negative offsets.
  function round(value) {
    const low = Math.floor(value);
    return value - low === .5 ? low + (low & 1) : Math.round(value);
  }

  function stars(opaque, seed, amplitude, frames) {
    const count = Math.min(opaque.length, Math.max(1, Math.ceil(Math.sqrt(opaque.length) * amplitude / 2)));
    const result = [];
    for (let j = 0; j < count; j++) {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
      const random = ((t ^ t >>> 14) >>> 0) / 4294967296;
      const k = j + Math.floor(random * (opaque.length - j));
      [opaque[k], opaque[j]] = [opaque[j], opaque[k]];
      result.push({center: opaque[j], peak: Math.floor(j * frames / count)});
    }
    return result;
  }

  function sparkle(frame, mask, lights, index, frames, amplitude) {
    const {data, width} = frame;
    function dot(i, white) {
      if (mask[i] && data[i * 4 + 3]) data.set(white ? [255, 255, 255] : [255, 244, 151], i * 4);
    }
    for (const {center, peak} of lights) {
      const delta = Math.abs(index - peak);
      const t = Math.min(delta, frames - delta) / frames;
      if (t >= .32) continue;
      dot(center, t < .12);
      const radius = Math.round(Math.min(2, amplitude * 1.5) * (1 - t / .24));
      for (let d = 1; d <= radius; d++) {
        if (center % width >= d) dot(center - d, false);
        if (center % width + d < width) dot(center + d, false);
        dot(center - d * width, false);
        dot(center + d * width, false);
      }
    }
  }

  function makeFrames({data, width, height}, mask, {effect, frames = 10, strength = 'normal', seed = 1}) {
    if (!Object.hasOwn(EFFECTS, effect) || !Object.hasOwn(amplitudes, strength) || !counts.includes(frames)) {
      throw new Error(t('motion.invalid'));
    }
    if (mask.length !== width * height || !mask.includes(1)) throw new Error(t('motion.select'));
    let top = height, bottom = -1;
    const opaque = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const y = Math.floor(i / width);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (data[i * 4 + 3]) opaque.push(i);
    }
    if (!opaque.length) throw new Error(t('motion.subject'));
    const base = Math.floor(opaque.at(-1) / width), span = base - Math.floor(opaque[0] / width) + 1;
    const amplitude = amplitudes[strength];
    const lights = effect === 'sparkle' ? stars(opaque, seed, amplitude, frames) : [];
    const result = [];
    const aligned = data.byteOffset % 4 ? data.slice() : data;
    const source = new Uint32Array(aligned.buffer, aligned.byteOffset, width * height);
    function selected(x, y) {
      return x >= 0 && x < width && mask[y * width + x];
    }
    // Flames and cloth hold on to what they touch. Where the moving part would pull away from a still
    // part of the drawing, the original dot stays, so no gap opens at the base.
    const anchored = effect === 'fire' || effect === 'wind';
    function attached(x, y) {
      return x >= 0 && x < width && y >= 0 && y < height && !mask[y * width + x] && (source[y * width + x] >>> 24) > 0;
    }
    for (let index = 0; index < frames; index++) {
      const phase = 2 * Math.PI * index / frames;
      const wave = Math.sin(phase);
      const frame = {data: data.slice(), width, height};
      result.push(frame);
      if (effect === 'sparkle') {
        sparkle(frame, mask, lights, index, frames, amplitude);
        continue;
      }
      if (effect === 'glow') {
        const change = Math.round(2 * wave) * Math.round(22 * amplitude);
        for (const i of opaque) {
          for (let c = i * 4; c < i * 4 + 3; c++) frame.data[c] += change;
        }
        continue;
      }
      const out = new Uint32Array(frame.data.buffer);
      const rippleY = effect === 'ripple' ?
        Int16Array.from({length: width}, (_, x) => round(1.30 * amplitude * Math.sin(phase - .29 * x))) : null;
      const stretch = Math.max(1, span + Math.round(1.3 * amplitude * wave));
      const shake = Math.round(1.35 * amplitude * Math.sin(phase * Math.floor(frames / 3)));
      for (let y = top; y <= bottom; y++) {
        const factor = (bottom - y + 1) / (bottom - top + 1);
        let dx = 0, sy = y;
        if (effect === 'ripple') dx = round(1.45 * amplitude * Math.sin(phase + .34 * y));
        if (effect === 'wind' || effect === 'fire') {
          dx = -round((.55 + 1.55 * factor) * amplitude * Math.sin(phase + .27 * y));
          if (effect === 'fire') sy += round(1.65 * factor * amplitude * Math.sin(phase + .2 * y));
        }
        if (effect === 'float') sy += Math.round(2 * amplitude * wave);
        if (effect === 'shake') dx = -shake;
        if (effect === 'breathe') {
          if (y > base || y <= base - stretch) sy = -1;
          else if (y < base) sy = base - Math.floor((base - y + .5) * span / stretch);
        }
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          if (!mask[i]) continue;
          const sx = x + dx;
          if (rippleY) {
            sy = y + rippleY[x];
            if (selected(sx, sy)) out[i] = source[sy * width + sx];
            else if (selected(sx, y)) out[i] = source[y * width + sx];
            else if (selected(x, sy)) out[i] = source[sy * width + x];
          } else {
            if (selected(sx, sy)) out[i] = source[sy * width + sx];
            else if (!anchored || !attached(sx, sy)) out[i] = 0;
          }
        }
      }
    }
    if (result.every(frame => frame.data.every((byte, i) => byte === result[0].data[i]))) {
      throw new Error(t('motion.expand'));
    }
    return result;
  }

  function join(parts) {
    const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let pos = 0;
    for (const part of parts) {
      bytes.set(part, pos);
      pos += part.length;
    }
    return bytes;
  }

  function be32(n) {
    return [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];
  }

  function chunk(name, ...parts) {
    const body = join([new TextEncoder().encode(name), ...parts]);
    return join([be32(body.length - 4), body, be32(pixels.crc32(body))]);
  }

  async function compress(bytes) {
    if (typeof CompressionStream !== 'undefined') {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    const blocks = [[120, 1]];
    let a = 1, b = 0;
    for (let pos = 0; pos < bytes.length; pos += 65535) {
      const block = bytes.subarray(pos, pos + 65535), n = block.length;
      blocks.push([Number(pos + n === bytes.length), n & 255, n >> 8, ~n & 255, ~n >> 8 & 255], block);
      for (const byte of block) {
        a = (a + byte) % 65521;
        b = (b + a) % 65521;
      }
    }
    return join([...blocks, be32(b * 65536 + a)]);
  }

  async function encodeApng(frames, fps, {scale = 1} = {}) {
    const width = frames[0].width * scale, height = frames[0].height * scale;
    const size = [...be32(width), ...be32(height)];
    const parts = [
      [137, 80, 78, 71, 13, 10, 26, 10],
      chunk('IHDR', size, [8, 6, 0, 0, 0]),
      chunk('acTL', be32(frames.length), be32(0)),
    ];
    let sequence = 0;
    const stride = width * 4;
    const rows = new Uint8Array((stride + 1) * height);
    for (const frame of frames) {
      parts.push(chunk('fcTL', be32(sequence++), size, be32(0), be32(0), [0, 1, 0, fps, 0, 0]));
      const {data} = scale === 1 ? frame : pixels.resizeNearest(frame, width, height);
      for (let y = 0; y < height; y++) {
        rows.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
      }
      const compressed = await compress(rows);
      parts.push(sequence === 1 ? chunk('IDAT', compressed) : chunk('fdAT', be32(sequence++), compressed));
    }
    parts.push(chunk('IEND'));
    return join(parts);
  }

  function lzw(indices) {
    const bytes = [], dictionary = new Map();
    let bits = 0, used = 0, width = 9, next = 258;
    function write(code) {
      bits |= code << used;
      used += width;
      while (used >= 8) {
        bytes.push(bits & 255);
        bits >>>= 8;
        used -= 8;
      }
      // The decoder adds each dictionary entry one code later.
      if (next === 1 << width && width < 12) width++;
    }
    write(256);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const symbol = indices[i], key = prefix * 256 + symbol;
      const match = dictionary.get(key);
      if (match !== undefined) {
        prefix = match;
        continue;
      }
      write(prefix);
      if (next < 4096) dictionary.set(key, next++);
      else {
        write(256);
        dictionary.clear();
        next = 258;
        width = 9;
      }
      prefix = symbol;
    }
    write(prefix);
    write(257);
    if (used) bytes.push(bits);
    return Uint8Array.from(bytes);
  }

  function rgbKey(data, p) {
    return (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
  }

  function gifPalette(frames) {
    const palette = pixels.sharedPalette(frames, 255);
    const table = new Uint8Array(256 * 3), lookup = new Map();
    palette.forEach((rgb, i) => {
      table.set(rgb, (i + 1) * 3);
      lookup.set(rgbKey(rgb, 0), i + 1);
    });
    // Quantize each distinct input color just once, even for long loops.
    if (palette.length === 255) {
      const missing = new Set();
      for (const {data} of frames) {
        for (let p = 0; p < data.length; p += 4) {
          if (data[p + 3] >= 105 && !lookup.has(rgbKey(data, p))) missing.add(rgbKey(data, p));
        }
      }
      const data = new Uint8ClampedArray(missing.size * 4);
      let p = 0;
      for (const key of missing) {
        data.set([key >> 16, key >> 8 & 255, key & 255, 255], p);
        p += 4;
      }
      pixels.mapToPalette({data}, palette);
      p = 0;
      for (const key of missing) {
        lookup.set(key, lookup.get(rgbKey(data, p)));
        p += 4;
      }
    }
    return {table, lookup};
  }

  function encodeGif(frames, fps, {scale = 1} = {}) {
    const width = frames[0].width * scale, height = frames[0].height * scale;
    const size = [width & 255, width >> 8, height & 255, height >> 8];
    const {table, lookup} = gifPalette(frames);
    const ascii = new TextEncoder();
    const parts = [
      ascii.encode('GIF89a'), size, [247, 0, 0], table,
      [33, 255, 11], ascii.encode('NETSCAPE2.0'), [3, 1, 0, 0, 0],
    ];
    const delay = Math.max(1, Math.round(100 / fps));
    const indices = new Uint8Array(width * height);
    for (const frame of frames) {
      const {data} = frame;
      for (let y = 0; y < frame.height; y++) {
        const row = y * scale * width;
        for (let x = 0; x < frame.width; x++) {
          const p = (y * frame.width + x) * 4;
          const color = data[p + 3] < 105 ? 0 : lookup.get(rgbKey(data, p));
          indices.fill(color, row + x * scale, row + (x + 1) * scale);
        }
        for (let k = 1; k < scale; k++) indices.copyWithin(row + k * width, row, row + width);
      }
      parts.push([33, 249, 4, 9, delay & 255, delay >> 8, 0, 0], [44, 0, 0, 0, 0], size, [0, 8]);
      const codes = lzw(indices);
      for (let i = 0; i < codes.length; i += 255) {
        const block = codes.subarray(i, i + 255);
        parts.push([block.length], block);
      }
      parts.push([0]);
    }
    parts.push([59]);
    return join(parts);
  }

  return {EFFECTS, makeFrames, selectSimilar, growMask, suggestMask, encodeApng, encodeGif};
})();
if (typeof module !== 'undefined') module.exports = MotionTools;
