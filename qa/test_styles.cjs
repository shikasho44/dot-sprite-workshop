// A missing brace hides every later rule inside the block before it, and nothing else complains.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
for (const name of ['style.css', 'sheet.css', 'studio-link.css', 'web/web.css']) {
  test(name + ' closes every block', () => {
    let depth = 0;
    const lines = fs.readFileSync(path.join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
    lines.forEach((line, i) => {
      if (/^\S.*\{/.test(line)) assert.equal(depth, 0, `${name}:${i + 1} starts inside another block`);
      for (const c of line) { if (c === '{') depth++; if (c === '}') depth--; }
      assert.ok(depth >= 0, `${name}:${i + 1}`);
    });
    assert.equal(depth, 0);
  });
}
