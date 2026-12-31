'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {inflateSync} = require('node:zlib');
const Pixel = require('../pixel-tools.js');
const Motion = require('../motion-tools.js');

// SHA-256 of each raw RGBA frame from motion.py with the perforated mask below.
const golden = {
  ripple: [
    '16cf0246abb0283ef12f27964e0d4f2b9158ce181c12d973b0113faa8e714c85',
    '9ab326c062a778f349be070acb5109ac5b5225ac903efa53935adca09cb51b7a',
    '573d4c87a93da05a651e744e1df20e9bbb9cfb69c37283b9bab931f072cc1f0a',
    '1bc11e4b7616b6caa0cf6299d0d7585ef565283503f0bd80d8240111d6ecaee7',
    'aa2ae58d3d1acf2a201275bbc349db90ba7f9687ade10ca948bc8abfc228a9d2',
    '07a31c7816ebd40d3adad83a4d6c295b675722cce404c6ec0638d2adf3bf03b4',
    'b04b88f4470a39b7bc90ddd7dd1e7a33f5717fd3ba880f73370e1d79e21147d2',
    '6d15d066882ea58b39ee226a65b2aa34dd7c6a129e90a557ba2a13824b91c146',
    'd715765511b9ff281eccfd1d31b66b4f7216c96152dd189a0211512728a31b3e',
    '47f27ce875841516d252bb08c5682dfe10dbb89cf4db328fd25d74c3a6e39e17',
  ],
  fire: [
    'bc711629f6ba243fe1bd93ec5f4e649a3d5669cbe0620ea20562fbf08f12e060',
    '80b8c31086532140407f0fffc7361584ccaa16e8aaf7d8e2ec5ed6a22ecf7e2d',
    '7e96aa03378ce82d0de205f5ad1ec5b657f2f75c71dfe3a2b1251706e6ed10c7',
    '372b80af6f2212d64233a0e6e0b00905bd2f16120cd27a93cdec94ee81d9cad3',
    '947ed0b65374c77756fc4bbefc67837c66623ebf0c7326e8331c96157b0f30ac',
    '55a9415c79154d2cff7fda020cdeaaed82387ae4fdf85b89cd921d9b3c43d771',
    '41070ff101e2a19eca8f468b1d5c3e53c117d438a31cb915525ae54a7a8b0bc9',
    '1018ea5c322fc6ebd4f19435912950dbfd09b0c3c2ce249f708be3f18d039019',
    'f7e4a282f26e61cd75d44d16ac830011469bfb18e7a6b6dfd55ab87fd6b75485',
    '447395f510b2c108f8d9451d12f0c2c115ef33217fe3428a9da869e8aec87692',
  ],
  wind: [
    '7dfdc351432691dabc2148f932ea6850a4afb521beca0fe4fda6a257a29021cd',
    'a5eb718849707baf6f7538f9d09ddbf6eb079db967bfc61076f28cf30f456638',
    '6d0b5a152ea8e16cc990ea8f38a9ce1fbd01ecab2910acb95ee9454d754b5ee9',
    '2463d0317d944b6a12cad3f444754cc11228f44026c97a55504dea9161349ca7',
    '15124d68fe79b9a1442ae9a6277608b21977a6d890ee169f2248fe505551232b',
    'dfc4ba0eeae0e84b0214985e1b8ad5917d50c389e0a1328ddba69b04784f7c1c',
    'ec394f0be10afd86813e8ad2ff9b00503aeadcd20fcb164c3657389d497381f7',
    '5325c3533657b178d7e27772dcac31d026440430bbc60b1fe1e30a86f3ad4157',
    'bfe8b6b56c965cc23b776e86f1b82da6775fdcf6cc89af0f6545ea9eb4c33574',
    'c5eba0abbad10aff93eafd9fffb0c03eea19af03f005ab53f7713201c881b8f5',
  ],
};

function chunks(bytes) {
  const png = Buffer.from(bytes);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [];
  let p = 8;
  while (p < png.length) {
    const end = p + 8 + png.readUInt32BE(p);
    assert.equal(Pixel.crc32(png.subarray(p + 4, end)), png.readUInt32BE(end));
    parts.push({type: png.toString('ascii', p + 4, p + 8), data: png.subarray(p + 8, end)});
    p = end + 4;
  }
  assert.equal(p, png.length);
  assert.equal(parts.at(-1).type, 'IEND');
  return parts;
}

function unpack(bytes, width, height) {
  const rows = inflateSync(bytes), stride = width * 4;
  assert.equal(rows.length, (stride + 1) * height);
  const data = new Uint8ClampedArray(height * stride);
  let p = 0, i = 0;
  for (let y = 0; y < height; y++) {
    const filter = rows[p++];
    for (let x = 0; x < stride; x++, i++) {
      const a = x < 4 ? 0 : data[i - 4], b = data[i - stride] || 0;
      const c = x < 4 ? 0 : data[i - stride - 4] || 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      assert.ok(filter <= 4);
      data[i] = (rows[p++] + [0, a, b, (a + b) >> 1, paeth][filter]) & 255;
    }
  }
  return data;
}

const parts = chunks(readFileSync(path.join(__dirname, '../samples/chest_1.png')));
assert.deepEqual([...parts[0].data.subarray(8)], [8, 6, 0, 0, 0]);
const chest = {width: 32, height: 32,
  data: unpack(Buffer.concat(parts.filter(p => p.type === 'IDAT').map(p => p.data)), 32, 32)};
const mask = Uint8Array.from({length: 1024}, (_, i) => {
  const x = i % 32, y = i >> 5;
  return x >= 2 && x < 30 && y >= 3 && y < 25 && (x + 2 * y) % 13 !== 0;
});

for (const effect of Object.keys(golden)) {
  test(effect + ' reproduces all ten Python frames', () => {
    const frames = Motion.makeFrames(chest, mask, {effect});
    assert.deepEqual(frames.map(f => createHash('sha256').update(f.data).digest('hex')), golden[effect]);
  });
}

function checkApng(bytes, frames, fps) {
  const parts = chunks(bytes);
  const {width, height} = frames[0];
  assert.equal(parts[0].type, 'IHDR');
  assert.equal(parts[0].data.readUInt32BE(), width);
  assert.equal(parts[0].data.readUInt32BE(4), height);
  assert.equal(parts[1].type, 'acTL');
  assert.equal(parts[1].data.readUInt32BE(), frames.length);
  assert.equal(parts[1].data.readUInt32BE(4), 0);
  let seq = 0;
  assert.equal(parts.length, 3 + 2 * frames.length);
  frames.forEach((frame, i) => {
    const control = parts[2 + 2 * i], image = parts[3 + 2 * i];
    assert.equal(control.type, 'fcTL');
    const d = control.data;
    assert.equal(d.readUInt32BE(), seq++);
    assert.deepEqual([4, 8, 12, 16].map(p => d.readUInt32BE(p)), [width, height, 0, 0]);
    assert.deepEqual([d.readUInt16BE(20), d.readUInt16BE(22), d[24], d[25]], [1, fps, 0, 0]);
    assert.equal(image.type, i ? 'fdAT' : 'IDAT');
    if (i) assert.equal(image.data.readUInt32BE(), seq++);
    assert.deepEqual(unpack(image.data.subarray(i ? 4 : 0), width, height), frame.data);
  });
}

function decodeLzw(bytes, min, size) {
  const clear = 1 << min, end = clear + 1;
  let dict, width, previous, bit = 0, n = 0, resets = 0;
  const output = new Uint8Array(size);
  width = min + 1;
  for (;;) {
    assert.ok(bit + width <= bytes.length * 8);
    let code = 0;
    for (let i = 0; i < width; i++, bit++) code |= ((bytes[bit >> 3] >> (bit % 8)) & 1) << i;
    if (code === end) break;
    if (code === clear) {
      dict = Array.from({length: clear + 2}, (_, i) => [i]);
      width = min + 1;
      previous = null;
      resets++;
      continue;
    }
    assert.ok(code <= dict.length);
    const entry = dict[code] || [...previous, previous[0]];
    output.set(entry, n);
    n += entry.length;
    if (previous && dict.length < 4096) {
      dict.push([...previous, entry[0]]);
      if (dict.length === 1 << width && width < 12) width++;
    }
    previous = entry;
  }
  assert.equal(n, size);
  return {output, resets};
}

function checkGif(bytes, frames, fps) {
  const gif = Buffer.from(bytes);
  const {width, height} = frames[0];
  assert.equal(gif.toString('ascii', 0, 6), 'GIF89a');
  assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [width, height]);
  assert.ok(gif[10] & 128);
  const table = gif.subarray(13, 13 + 3 * (2 << (gif[10] & 7)));
  let p = 13 + table.length, resets = 0;
  assert.deepEqual([...gif.subarray(p, p + 3)], [33, 255, 11]);
  assert.equal(gif.toString('ascii', p + 3, p + 14), 'NETSCAPE2.0');
  assert.deepEqual([...gif.subarray(p + 14, p + 19)], [3, 1, 0, 0, 0]);
  p += 19;
  for (const frame of frames) {
    assert.deepEqual([...gif.subarray(p, p + 4)], [33, 249, 4, 9]);
    assert.equal(gif.readUInt16LE(p + 4), Math.round(100 / fps));
    const transparent = gif[p + 6];
    assert.equal(gif[p + 7], 0);
    p += 8;
    assert.equal(gif[p], 44);
    assert.deepEqual([1, 3, 5, 7].map(offset => gif.readUInt16LE(p + offset)), [0, 0, width, height]);
    assert.equal(gif[p + 9], 0);
    p += 10;
    const min = gif[p++], blocks = [];
    while (gif[p]) {
      const length = gif[p++];
      blocks.push(gif.subarray(p, p + length));
      p += length;
    }
    p++;
    const decoded = decodeLzw(Buffer.concat(blocks), min, width * height);
    resets += decoded.resets;
    const rgba = new Uint8ClampedArray(frame.data.length);
    decoded.output.forEach((index, i) => {
      if (index === transparent) return;
      rgba.set(table.subarray(index * 3, index * 3 + 3), i * 4);
      rgba[i * 4 + 3] = 255;
    });
    const expected = frame.data.slice();
    for (let i = 0; i < expected.length; i += 4) if (!expected[i + 3]) expected.fill(0, i, i + 4);
    assert.deepEqual(rgba, expected);
  }
  assert.equal(gif[p], 59);
  assert.equal(p + 1, gif.length);
  return resets;
}

for (const effect of ['ripple', 'wind', 'fire', 'float', 'sparkle', 'glow', 'breathe', 'shake']) {
  test(effect + ' keeps unselected pixels and round-trips at every length', async () => {
    const counts = [4, 6, 8, 10, 12, 16, 24];
    for (const [j, frames] of counts.entries()) {
      const fps = [4, 6, 8, 10, 12, 15, 20][j];
      const sequence = Motion.makeFrames(chest, mask, {effect, frames});
      assert.equal(sequence.length, frames);
      assert.ok(sequence.some(f => f.data.some((v, i) => v !== sequence[0].data[i])));
      for (const frame of sequence) {
        assert.ok(frame.data.every((v, i) => mask[i >> 2] || v === chest.data[i]));
      }
      checkGif(Motion.encodeGif(sequence, fps), sequence, fps);
      checkApng(await Motion.encodeApng(sequence, fps), sequence, fps);
    }
  });
}

test('similar colors respect four neighbors, row boundaries, alpha and tolerance', () => {
  const image = {width: 3, height: 2,
    data: new Uint8ClampedArray([10, 10, 0, 255, 34, 0, 0, 255, 0, 0, 0, 0,
      35, 0, 0, 255, 10, 0, 0, 0, 10, 10, 0, 255])};
  assert.deepEqual([...Motion.selectSimilar(image, 0, 0)], [1, 1, 0, 0, 0, 0]);
  assert.deepEqual([...Motion.selectSimilar(image, 0, 0, {contiguous: false})], [1, 1, 0, 0, 0, 1]);
  assert.deepEqual([...Motion.selectSimilar(image, 0, 0, {tolerance: 0})], [1, 0, 0, 0, 0, 0]);
  assert.deepEqual(Motion.selectSimilar(image, 2, 0), new Uint8Array(6));
  assert.deepEqual([...Motion.growMask(Uint8Array.of(0, 0, 1, 0, 0, 0), 3, 2, 1)], [0, 1, 1, 0, 1, 1]);
  assert.deepEqual(Motion.growMask(mask, 32, 32, 0), mask);
});

test('scaled formats and stored deflate across 65535-byte block boundary', async () => {
  const frames = Motion.makeFrames(chest, mask, {effect: 'glow', frames: 4});
  const scaled = frames.map(f => Pixel.resizeNearest(f, 128, 128));
  checkGif(Motion.encodeGif(frames, 15, {scale: 4}), scaled, 15);
  const stream = globalThis.CompressionStream;
  try {
    globalThis.CompressionStream = undefined;
    checkApng(await Motion.encodeApng(frames, 15, {scale: 4}), scaled, 15);
  } finally { globalThis.CompressionStream = stream; }
});

test('GIF shares reduced colors and resets a full LZW dictionary', () => {
  const frames = [1, 2].map(seed => {
    const data = new Uint8ClampedArray(128 * 128 * 4);
    for (let p = 0; p < data.length; p += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data.set([seed >>> 24, seed >>> 16 & 255, 34, p % 11 ? 255 : 0], p);
    }
    return {data, width: 128, height: 128};
  });
  const palette = Pixel.sharedPalette(frames, 255);
  const expected = structuredClone(frames);
  expected.forEach(frame => Pixel.mapToPalette(frame, palette));
  assert.ok(checkGif(Motion.encodeGif(frames, 12), expected, 12) > 2);
});

test('invalid settings, empty selections and identical frames give guidance', () => {
  assert.throws(() => Motion.makeFrames(chest, mask, {effect: 'wind', frames: 5}), /コマ数/);
  assert.throws(() => Motion.makeFrames(chest, new Uint8Array(1024), {effect: 'wind'}), /範囲/);
  const single = new Uint8Array(1024);
  single[chest.data.findIndex((v, i) => (i & 3) === 3 && v) >> 2] = 1;
  assert.throws(() => Motion.makeFrames(chest, single, {effect: 'ripple'}), /動きが出ません/);
});

test('shape suggestions preserve nearby unselected artwork', () => {
  const image = {width: 7, height: 6, data: new Uint8ClampedArray(7 * 6 * 4)};
  const red = [255, 78, 10, 255], blue = [10, 55, 255, 255];
  for (const i of [9, 16, 17, 39]) image.data.set(red, i * 4);
  image.data.set(blue, 10 * 4);
  image.data.set([255, 255, 255, 255], 38 * 4);
  const wind = Motion.suggestMask(image, 'wind');
  assert.ok(wind[7] && wind[9] && wind[12] && !wind[13] && !wind[38]);
  assert.ok(!wind.slice(0, 7).includes(1));
  const fire = Motion.suggestMask(image, 'fire');
  assert.ok(fire[9] && fire[16] && fire[17] && !fire[10] && !fire[39]);
  const ripple = Motion.suggestMask(image, 'ripple');
  assert.ok(ripple[10] && !ripple[9]);
  assert.equal(Motion.suggestMask(image, 'sparkle').indexOf(1), 38);
  assert.equal(Motion.suggestMask(image, 'glow').indexOf(1), 38);
});

test('vertical and horizontal motion vacate the source and clip at the canvas', () => {
  const image = {width: 5, height: 5, data: new Uint8ClampedArray(100)};
  const all = new Uint8Array(25).fill(1);
  image.data.set([5, 10, 15, 255], 48);
  const sequence = effect => Motion.makeFrames(image, all, {effect, frames: 4});
  const floating = sequence('float');
  assert.equal(floating[1].data[2 * 4 + 3], 255);
  assert.equal(floating[1].data[51], 0);
  assert.equal(floating[3].data[22 * 4 + 3], 255);
  const shaking = sequence('shake');
  assert.equal(shaking[1].data[13 * 4 + 3], 255);
  assert.equal(shaking[3].data[11 * 4 + 3], 255);
  image.data.set([70, 80, 90, 255], 7 * 4);
  assert.equal(sequence('float')[1].data.filter((v, i) => i % 4 === 3 && v).length, 1);
  const breathing = sequence('breathe');
  assert.ok(breathing.every(f => f.data[48] === 5 && f.data[51] === 255));
  assert.equal(breathing[1].data[2 * 4], 70);
  assert.equal(breathing[3].data[7 * 4 + 3], 0);
});

test('sparkle is seeded and glow uses at most five steps without touching transparent pixels', () => {
  const full = new Uint8Array(1024).fill(1);
  const run = (effect, seed) => Motion.makeFrames(chest, full, {effect, frames: 24, seed});
  const stars = run('sparkle', 3), glow = run('glow', 1);
  assert.deepEqual(stars, run('sparkle', 3));
  assert.notDeepEqual(stars, run('sparkle', 4));
  for (let i = 0; i < chest.data.length; i++) {
    if (!chest.data[i | 3] || i % 4 === 3) {
      assert.ok(stars.every(f => f.data[i] === chest.data[i]));
      assert.ok(glow.every(f => f.data[i] === chest.data[i]));
    }
    assert.ok(new Set(glow.map(f => f.data[i])).size <= 5);
  }
});

test('all strengths work with a 128px image and 24 frames', () => {
  const image = Pixel.resizeNearest(chest, 128, 128);
  const before = image.data.slice(), all = new Uint8Array(16384).fill(1);
  for (const effect of Object.keys(Motion.EFFECTS)) {
    for (const strength of ['weak', 'normal', 'strong']) {
      const frames = Motion.makeFrames(image, all, {effect, strength, frames: 24});
      assert.equal(frames.length, 24);
      assert.ok(frames.every(f => f.width === 128 && f.height === 128 && f.data.length === 65536));
    }
  }
  assert.deepEqual(image.data, before);
});
