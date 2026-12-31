'use strict';

(() => {
  const messages = {
    type: '10 MB以下のPNG・JPEG・WebPを選んでください。',
    area: '2,000万画素以下の画像を選んでください。',
    file: '画像を開けませんでした。別の画像を選んでください。',
    empty: '絵が残りませんでした。背景を「そのまま」にするか、点を消す設定を外してください。',
    palette: '配色ファイルを選んでください。',
    range: '大きさは16〜64、余白は0〜6、色数は4〜32の整数にしてください。',
    convert: '変換できませんでした。元の画像や設定を確認してください。',
    save: 'PNGを保存できませんでした。',
    storage: '絵を渡せませんでした。PNGを保存して「動かす」で開いてください。',
    sample: '見本の宝箱',
    fallback: '格子が見つからなかったので、なめらかに縮めました。',
    grid: period => `約${period.toFixed(1)} px角のドットを拾いました。`,
    shrunk: '元のドットが収まらないので縮めました。',
    used: count => `${count}色を使いました。`,
  };
  const byId = id => document.getElementById(id);
  const form = byId('settings');
  const source = byId('source');
  const output = byId('result');
  const input = byId('file');
  const palette = byId('palette');
  const paletteFile = byId('palette-file');
  const sizeButtons = [...document.querySelectorAll('[data-size]')];
  const sample = byId('sample');
  let original, prepared, preparedKey, paletteColors, paletteError;
  let revision = 0, frame = 0;
  spriteHandoff.destinations.motion = './motion.html';

  for (const [id, preset] of Object.entries(PixelTools.PRESETS)) {
    palette.lastElementChild.before(new Option(preset.label, id));
  }

  function showColors(colors) {
    byId('used').replaceChildren(...colors.map(rgb => {
      const chip = document.createElement('span');
      chip.className = 'swatch';
      chip.title = PixelTools.rgbToHex(rgb);
      chip.style.backgroundColor = chip.title;
      return chip;
    }));
  }

  function paint(canvas, image) {
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').putImageData(image, 0, 0);
  }

  function allowSave(allowed) {
    byId('save').disabled = byId('animate').disabled = !allowed;
  }

  function clearResult() {
    allowSave(false);
    byId('summary').textContent = byId('result-size').textContent = '';
    showColors([]);
    output.getContext('2d').clearRect(0, 0, output.width, output.height);
    for (const button of sizeButtons) {
      const preview = button.querySelector('canvas');
      preview.getContext('2d').clearRect(0, 0, preview.width, preview.height);
      button.setAttribute('aria-pressed', 'false');
    }
  }

  function render() {
    frame = 0;
    byId('setting-error').textContent = byId('export-error').textContent = '';
    if (!form.checkValidity()) {
      byId('setting-error').textContent = messages.range;
      return clearResult();
    }
    if (!original) return clearResult();
    const fixed = palette.value === 'file' ? paletteColors :
      PixelTools.PRESETS[palette.value]?.colors.map(PixelTools.hexToRgb);
    if (palette.value === 'file' && !fixed) {
      byId('setting-error').textContent = paletteError || messages.palette;
      return clearResult();
    }
    const size = byId('size').valueAsNumber;
    const options = {
      margin: byId('margin').valueAsNumber, colors: byId('colors').valueAsNumber, palette: fixed,
      resize: byId('resize').value, cut: byId('cut').value, clean: byId('clean').checked,
      smoothDots: byId('dots').checked,
      outline: PixelTools.outlineColor(byId('outline').value, byId('outline-color').value),
    };
    try {
      const key = options.resize + '/' + options.cut;
      if (key !== preparedKey) {
        prepared = null;
        prepared = PixelTools.prepareImage(original, options);
        preparedKey = key;
      }
      if (!prepared) {
        byId('setting-error').textContent = messages.empty;
        return clearResult();
      }
      let result;
      for (const button of sizeButtons) {
        const n = Number(button.dataset.size);
        const preview = PixelTools.convertPrepared(prepared, {...options, size: n});
        paint(button.querySelector('canvas'), preview.image);
        button.setAttribute('aria-pressed', String(size === n));
        if (size === n) result = preview;
      }
      result ??= PixelTools.convertPrepared(prepared, {...options, size});
      paint(output, result.image);
      byId('result-size').textContent = `${size} × ${size} px`;
      showColors(result.colors);
      if (!result.colors.length) {
        byId('setting-error').textContent = messages.empty;
        return allowSave(false);
      }
      const notes = [messages.used(result.colors.length)];
      if (result.noGrid) notes.push(messages.fallback);
      if (result.gridFound) notes.push(messages.grid(result.period));
      if (result.dots && result.shrunk) notes.push(messages.shrunk);
      byId('summary').textContent = notes.join(' ');
      allowSave(true);
    } catch {
      clearResult();
      byId('setting-error').textContent = messages.convert;
    }
  }

  function refresh() {
    byId('colors').disabled = palette.value !== 'auto';
    byId('custom').hidden = palette.value !== 'file';
    byId('outline-color').parentElement.hidden = byId('outline').value !== 'custom';
    allowSave(false);
    if (!frame) frame = requestAnimationFrame(render);
  }

  async function load(file) {
    const token = ++revision;
    const error = byId('file-error');
    error.textContent = '';
    if (file && (file.size > 10 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type))) {
      error.textContent = messages.type;
      return;
    }
    let bitmap;
    try {
      if (file) bitmap = await createImageBitmap(file);
      else {
        bitmap = sample.querySelector('img');
        await bitmap.decode();
      }
      if (token !== revision) return;
      const width = bitmap.naturalWidth || bitmap.width, height = bitmap.naturalHeight || bitmap.height;
      if (width * height > 20_000_000) {
        error.textContent = messages.area;
        return;
      }
      const canvas = PixelTools.canvas(width, height);
      const context = canvas.getContext('2d', {willReadFrequently: true});
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, width, height);
      canvas.width = canvas.height = 1;
      const scale = Math.min(1, 640 / Math.max(width, height));
      source.width = Math.max(1, Math.round(width * scale));
      source.height = Math.max(1, Math.round(height * scale));
      source.classList.toggle('pixelated', Math.max(width, height) <= 64);
      source.getContext('2d').drawImage(bitmap, 0, 0, source.width, source.height);
      original = pixels;
      prepared = preparedKey = null;
      byId('source-name').textContent = file ? file.name : messages.sample;
      byId('dimensions').textContent = `${width} × ${height} px`;
      refresh();
    } catch {
      if (token === revision) error.textContent = messages.file;
    } finally { bitmap?.close?.(); }
  }

  input.addEventListener('change', () => {
    if (input.files.length) load(input.files[0]);
    input.value = '';
  });
  sample.addEventListener('click', () => load());
  document.addEventListener('dragover', event => {
    event.preventDefault();
    byId('drop').classList.add('over');
  });
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) byId('drop').classList.remove('over');
  });
  document.addEventListener('drop', event => {
    event.preventDefault();
    byId('drop').classList.remove('over');
    if (event.dataTransfer.files.length) load(event.dataTransfer.files[0]);
  });
  document.addEventListener('paste', event => {
    const image = [...event.clipboardData.files].find(file => file.type.startsWith('image/'));
    if (image) { event.preventDefault(); load(image); }
  });

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', event => {
    if (event.target !== paletteFile) refresh();
  });
  paletteFile.addEventListener('change', async () => {
    const file = paletteFile.files[0];
    paletteColors = paletteError = null;
    allowSave(false);
    if (file) {
      try {
        const colors = await PixelTools.readPaletteFile(file);
        if (paletteFile.files[0] === file) paletteColors = colors;
      } catch (error) {
        if (paletteFile.files[0] === file) paletteError = error.message;
      }
    }
    refresh();
  });
  for (const button of sizeButtons) {
    button.addEventListener('click', () => {
      byId('size').value = button.dataset.size;
      refresh();
    });
  }
  byId('backdrop').addEventListener('change', event => {
    byId('comparison').dataset.backdrop = event.target.value;
  });
  byId('save').addEventListener('click', async () => {
    try {
      const factor = Number(byId('scale').value);
      const png = PixelTools.scaled(output, factor);
      PixelTools.download(await PixelTools.toBlob(png), `sprite-${png.width}px.png`);
    } catch { byId('export-error').textContent = messages.save; }
  });
  byId('animate').addEventListener('click', async () => {
    try {
      const file = await spriteHandoff.pack(output.toDataURL('image/png'), 'sprite.png');
      spriteHandoff.send('motion', [file]);
    } catch { byId('export-error').textContent = messages.storage; }
  });
  load();
})();
