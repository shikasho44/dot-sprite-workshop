'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const vm = require('node:vm');
const tools = require('../pixel-tools.js');

// Pin the last sheet implementation before the move, even after merging.
// In restricted shells: git show a2e963d:sheet.js | node qa/test_pixel_tools.cjs --legacy-stdin
const old = (process.argv.includes('--legacy-stdin') ? require('node:fs').readFileSync(0, 'utf8') :
  execFileSync('git', ['show', 'a2e963d0326d232f5629e95c4b26917c66e31fd1:sheet.js'],
    {cwd: __dirname, encoding: 'utf8', windowsHide: true})).replaceAll('\r\n', '\n');
class TestImageData {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}
const legacy = {Uint8ClampedArray, ImageData: TestImageData, PixelTools: tools};
for (const name of ['readBackground', 'colorDistance', 'cutBackground', 'contentBounds', 'cropPixels',
  'smoothSprite', 'gridSprite', 'colorCount']) {
  const start = old.indexOf('function ' + name + '(');
  assert.ok(start >= 0);
  vm.runInNewContext(old.slice(start, old.indexOf('\n}', start) + 2), legacy);
}

const colors = {
  '.': [0, 0, 0, 0], '#': [97, 13, 41, 255], 'x': [5, 19, 20, 255],
  w: [255, 255, 255, 255], g: [223, 230, 255, 255], d: [222, 255, 255, 255],
  a: [0, 32, 78, 84], b: [0, 32, 78, 85],
};
function pixels(...rows) {
  return {width: rows[0].length, height: rows.length,
    data: Uint8ClampedArray.from([...rows.join('')].flatMap(c => colors[c]))};
}
const ink = colors.x.slice(0, 3);

test('outline stops after one pixel, optionally includes corners, and clips at edges', () => {
  const dot = () => pixels('...', '.#.', '...');
  assert.deepEqual(tools.addOutline(dot(), ink), pixels('.x.', 'x#x', '.x.'));
  assert.deepEqual(tools.addOutline(dot(), ink, {corners: true}), pixels('xxx', 'x#x', 'xxx'));
  assert.deepEqual(tools.addOutline(pixels('#..', '...'), ink), pixels('#x.', 'x..'));
  assert.deepEqual(tools.addOutline(pixels('...'), ink), pixels('...'));
});

test('speck removal respects diagonal neighbors, row boundaries and maximum size', () => {
  const dots = () => pixels('....#', '#....', '.x...', '...##', '...x.');
  assert.deepEqual(tools.removeSpecks(dots()), pixels('.....', '#....', '.x...', '...##', '...x.'));
  assert.deepEqual(tools.removeSpecks(dots(), 2), pixels('.....', '.....', '.....', '...##', '...x.'));
  assert.deepEqual(tools.removeSpecks(dots(), 0), dots());
});

test('interior single-color outliers require a strict majority, never change borders or pairs', () => {
  assert.deepEqual(tools.cleanDots(pixels('###', '#x#', 'ww#')), pixels('###', '###', 'ww#'));
  for (const p of [pixels('###', '#xw', 'www'), pixels('###', '#xx', '###'), pixels('.##', '#x#', '###')]) {
    assert.deepEqual(tools.cleanDots(structuredClone(p)), p);
  }
});

test('background flood, holes and crop match the original sheet byte for byte', () => {
  for (const input of [
    pixels('wwwwwww', 'wg###dw', 'ww#w#ww', 'ww###ww', 'wwwwwww'),
    pixels('wwwwwwww', 'w######w', 'w#wwww#w', 'w#wwww#w', 'w#wwww#w', 'w######w', 'wwwwwwww'),
    pixels('wwww', 'wwww'), pixels('w'), pixels('w', '#', 'w'),
    pixels('....', '.ab.', '.#..', '....'), pixels('....'), pixels('##w..ww', 'wwdggww'),
  ]) {
    const before = structuredClone(input), after = structuredClone(input);
    const args = [input.data, input.width, input.height];
    assert.deepEqual(tools.readBackground(...args), Array.from(legacy.readBackground(...args)));
    legacy.cutBackground(before);
    tools.cutBackground(after, 'all');
    assert.deepEqual(after, before);
    for (const item of [input, after]) {
      const expected = legacy.contentBounds(item);
      const bounds = tools.contentBounds(item);
      assert.deepEqual(bounds, expected && Array.from(expected));
      if (expected) assert.deepEqual(tools.cropPixels(item, bounds), {...legacy.cropPixels(item, expected)});
    }
  }
});

function enclosed(size, count) {
  const image = new TestImageData(size, size);
  image.data.fill(255);
  const step = size / count;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const dx = x % step, dy = y % step;
      if (dx < 4 || dy < 4 || dx >= step - 4 || dy >= step - 4 || (dx === 4 && dy === 4)) {
        image.data[(y * size + x) * 4] = x < size / 2 ? 0 : 210;
      }
    }
  }
  return image;
}

test('automatic cut matches the previous RGBA output without per-hole image buffers', t => {
  const allocations = [];
  function tracked(ArrayType) {
    return class extends ArrayType {
      constructor(length) { super(length); allocations.push(this.byteLength); }
    };
  }
  const source = require('node:fs').readFileSync(require.resolve('../pixel-tools.js'), 'utf8');
  const pixel = vm.runInNewContext(source + '\nPixelTools', {
    Uint8Array: tracked(Uint8Array), Int32Array: tracked(Int32Array), Math,
  });
  for (const [size, count, crc] of [[120, 6, 3282747223], [400, 10, 3808939927], [4000, 20, 2139937015]]) {
    const image = enclosed(size, count);
    allocations.length = 0;
    const start = performance.now();
    (size === 4000 ? tools : pixel).cutBackground(image);
    t.diagnostic(`${size}×${size}, ${count ** 2} holes: ${Math.round(performance.now() - start)} ms`);
    assert.equal(tools.crc32(image.data), crc);
    if (size !== 4000) assert.ok(allocations.filter(bytes => bytes >= size * size).length <= 2);
  }
});

test('automatic background removal leaves the source and transparent sprites intact', () => {
  const bg = pixels('wwwww', 'wg#dw', 'wwwww');
  const initial = structuredClone(bg);
  assert.deepEqual(tools.prepareImage(bg).bounds, [2, 1, 2, 1]);
  assert.deepEqual(bg, initial);
  assert.deepEqual(tools.prepareImage(bg, {cut: 'keep'}).bounds, [0, 0, 5, 3]);
  assert.equal(tools.prepareImage(pixels('www')), null);
  assert.deepEqual(tools.prepareImage(pixels('.w.')).bounds, [1, 0, 1, 1]);
});

test('zero margin reserves a full outline and maps it to the nearest palette entry', () => {
  const palette = [colors['#'].slice(0, 3), ink];
  const opts = {size: 16, margin: 0, resize: 'grid', cut: 'keep', palette};
  const plain = tools.convertImage(pixels('##', '##'), opts);
  assert.deepEqual(tools.contentBounds(plain.image), [0, 0, 16, 16]);
  const result = tools.convertImage(pixels('##', '##'), {...opts, outline: [0, 0, 0]});
  assert.deepEqual(result.colors, [ink, palette[0]]);
  assert.equal(result.gridFound, false);
  assert.equal(result.shrunk, false);
  assert.deepEqual([...result.image.data.slice(4, 8)], colors.x);
  assert.deepEqual([...result.image.data.slice(68, 72)], colors['#']);
  assert.equal(tools.fitForOutline(2), 2);
});

test('grid conversion reports original dots and any further reduction', () => {
  const source = tools.resizeNearest(pixels(...Array.from({length: 16}, (_, i) => (i % 2 ? '#x' : 'x#').repeat(8))), 64, 64);
  const result = tools.convertImage(source, {size: 16, margin: 2, resize: 'grid', cut: 'keep'});
  assert.equal(result.gridFound, true);
  assert.deepEqual(result.dots, [16, 16]);
  assert.equal(result.shrunk, true);
  assert.equal(result.colors.length, 2);
});

test('grid placement matches the original sheet before color reduction', () => {
  const dots = pixels('.x#x#.', '.#x#x.', '.x#x#.', '.#x#x.');
  for (const [size, margin] of [[16, 2], [24, 0], [32, 3], [48, 4], [64, 1]]) {
    const source = tools.prepareImage(dots, {resize: 'grid'});
    const expected = legacy.gridSprite(dots, null, null, size, margin);
    const actual = tools.placeSprite(source, size, margin);
    assert.deepEqual(actual.image.data, expected.image.data);
    assert.equal(actual.period, expected.period);
  }
});

test('smooth and grid fallback use the original Canvas calls and rounding', t => {
  global.ImageData = TestImageData;
  t.after(() => { delete global.ImageData; });
  const pixels = new TestImageData(28, 13);
  pixels.data.fill(255, 28 * 4, 28 * 12 * 4);
  function record(run) {
    const calls = [];
    const tile = {getContext: () => ({
      putImageData: (...args) => calls.push(['put', tile.width, tile.height, ...args]),
    })};
    const context = {
      clearRect: (...args) => calls.push(['clear', ...args]),
      drawImage: (source, ...args) => calls.push(['draw', context.imageSmoothingQuality, source === tile, ...args]),
      getImageData: (...args) => calls.push(['read', ...args]),
    };
    run(tile, {getContext: (...args) => {
      calls.push(['context', args[0], args[1].willReadFrequently]);
      return context;
    }});
    return calls;
  }
  for (const resize of ['smooth', 'grid']) {
    const source = tools.prepareImage(pixels, {resize});
    const original = resize === 'smooth' ? legacy.smoothSprite : legacy.gridSprite;
    const expected = record((tile, output) => original(pixels, tile, output, 16, 1));
    const actual = record((tile, output) => tools.placeSprite(source, 16, 1, tile, output));
    assert.deepEqual(actual, expected);
  }
});
