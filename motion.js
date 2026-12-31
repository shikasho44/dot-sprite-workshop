'use strict';
(async () => {
  async function encode({format, frames, fps, scale, entries}) {
    if (format === 'gif' || format === 'zip') {
      const blob = new Blob([MotionTools.encodeGif(frames, fps, {scale})], {type: 'image/gif'});
      if (format === 'gif') return blob;
      entries.push({name: 'motion.gif', blob});
    }
    const blob = new Blob([await MotionTools.encodeApng(frames, fps, {scale})], {type: 'image/apng'});
    if (format === 'apng') return blob;
    entries.push({name: 'motion.apng', blob});
    return PixelTools.makeZip(entries);
  }

  // Keep palette reduction, compression and ZIP checksums off the UI thread.
  if (typeof document === 'undefined') {
    importScripts('pixel-tools.js', 'motion-tools.js');
    self.onmessage = async event => {
      try { self.postMessage(await encode(event.data)); }
      catch { self.postMessage(null); }
    };
    return;
  }

  const scriptURL = document.currentScript?.src;
  await WorkshopI18n.ready;
  const text = {
    png: t('motion.limits'),
    restore: t('motion.restore'),
    empty: t('motion.empty'),
    paint: t('motion.help'),
    similar: t('motion.similarHelp'),
    play: t('motion.play'), pause: t('motion.pause'),
    info: (n, fps) => t('motion.info', {count: n, fps}),
    preparing: t('motion.preparing'),
    sending: t('motion.sending'),
    label: n => t('history.motion', {count: n}),
    failed: t('motion.failed'),
    saved: t('motion.saved'),
  };
  const get = name => document.getElementById('motion-' + name);
  const dialog = get('dialog');
  const input = get('input'), controls = get('controls'), status = get('status');
  const canvas = get('mask'), preview = get('preview');
  const context = canvas.getContext('2d'), display = preview.getContext('2d');
  // Some browsers smooth a small canvas when they composite it, so enlarge the dots here.
  const dots = document.createElement('canvas');
  const effect = get('effect'), strength = get('strength'), count = get('frames'), fps = get('fps');
  const play = get('play'), step = get('step'), original = get('original');
  const similar = get('similar'), size = get('size'), tolerance = get('tolerance'), undo = get('undo');
  const actions = {gif: get('gif'), apng: get('apng'), sheet: get('sheet'), zip: get('export'), studio: get('send')};
  const studio = typeof projectAPI !== 'undefined' && typeof projectAPI?.saveStudio === 'function';
  if (actions.studio) actions.studio.hidden = !studio;
  for (const [key, name] of Object.entries(MotionTools.EFFECTS)) effect.add(new Option(name, key));
  let state = null, revision = 0, timer = 0, pending = 0, worker = null;
  let stroke = null;

  function settings() {
    return {effect: effect.value, strength: strength.value, frames: Number(count.value), fps: Number(fps.value)};
  }

  function reset() {
    revision++;
    clearTimeout(timer);
    clearTimeout(pending);
    pending = 0;
    worker?.terminate();
    worker = null;
    state = stroke = null;
    controls.disabled = true;
    input.disabled = false;
    canvas.tabIndex = -1;
    original.checked = false;
    get('counter').textContent = status.textContent = '';
    context.clearRect(0, 0, canvas.width, canvas.height);
    display.clearRect(0, 0, preview.width, preview.height);
  }

  function openEditor() {
    if (dialog?.showModal && !dialog.open) dialog.showModal();
  }
  if (dialog?.showModal) {
    get('close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      reset();
      input.value = '';
    });
  } else if (get('close')) get('close').hidden = true;
  get('open')?.addEventListener('click', openEditor);
  document.getElementById('results')?.addEventListener('click', event => {
    const tile = event.target.closest('[data-motion]')?.closest('.tile');
    if (!tile) return;
    input.value = '';
    openEditor();
    load(tile.querySelector('img').src);
  });
  input.addEventListener('change', () => {
    if (input.files[0]) load(input.files[0]);
  });
  for (const sample of document.querySelectorAll('[data-sample]')) {
    sample.addEventListener('click', () => {
      if (input.disabled) return;
      input.value = '';
      document.querySelector('#receive-error').textContent = '';
      return load(null, null, sample);
    });
  }

  async function readPng(source) {
    let blob = source;
    if (typeof source === 'string') {
      if (source.startsWith('data:image/png;base64,')) {
        blob = new Blob([Uint8Array.from(atob(source.split(',')[1]), c => c.charCodeAt(0))], {type: 'image/png'});
      } else {
        const response = await fetch(source);
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
    }
    if (blob.size > 256 * 1024) throw new Error();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
        view.getUint32(12) !== 0x49484452 || view.getUint32(16) > 128 || view.getUint32(20) > 128) throw new Error();
    for (let p = 8; p + 12 <= bytes.length; p += view.getUint32(p) + 12) {
      if (view.getUint32(p + 4) === 0x6163544c) throw new Error();
    }
    const bitmap = await createImageBitmap(blob);
    try {
      const {width, height} = bitmap;
      if (width > 128 || height > 128) throw new Error();
      const sourceCanvas = PixelTools.canvas(width, height);
      const ctx = sourceCanvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const image = ctx.getImageData(0, 0, width, height);
      let binary = '';
      for (let p = 0; p < bytes.length; p += 8192) binary += String.fromCharCode(...bytes.subarray(p, p + 8192));
      return {image, sourceCanvas, encoded: btoa(binary)};
    } finally { bitmap.close(); }
  }

  async function load(source, saved, sample) {
    reset();
    const id = revision;
    try {
      if (sample) {
        const image = sample.querySelector('img');
        await image.decode();
        if (id !== revision) return;
        source = await PixelTools.toBlob(PixelTools.scaled(image, 1));
        if (id !== revision) return;
      }
      const sprite = await readPng(source);
      if (id !== revision) return;
      if (sample) effect.value = sample.dataset.sample;
      const {width, height} = sprite.image;
      if (saved && saved.mask.length !== width * height) throw new Error();
      if (saved) {
        effect.value = saved.effect;
        strength.value = saved.strength ?? 'normal';
        count.value = saved.frames ?? 10;
        fps.value = saved.fps ?? 10;
      }
      const mask = saved ? Uint8Array.from(saved.mask, Number) : MotionTools.suggestMask(sprite.image, effect.value, strength.value);
      const grid = Math.max(4, Math.ceil(360 / Math.max(width, height)));
      canvas.width = width * grid;
      canvas.height = height * grid;
      preview.width = width * grid;
      preview.height = height * grid;
      dots.width = width;
      dots.height = height;
      for (const element of [canvas, preview]) {
        element.style.width = width >= height ? '100%' : 'auto';
        element.style.height = width < height ? '100%' : 'auto';
      }
      state = {...sprite, mask, grid, x: 0, y: 0, history: [], frames: [], index: 0, automatic: !saved,
        playing: !matchMedia('(prefers-reduced-motion: reduce)').matches};
      canvas.tabIndex = 0;
      controls.disabled = false;
      drawSelection();
      rebuild();
      if (!saved && !mask.includes(1)) status.textContent = text.empty;
    } catch {
      if (id !== revision) return;
      input.value = '';
      status.textContent = saved ? text.restore : sample ? t('motion.sampleError') : text.png;
      if (saved) throw new Error(text.restore);
    }
  }

  window.restoreMotion = saved => {
    input.value = '';
    openEditor();
    return load('data:image/png;base64,' + saved.image, saved);
  };

  function drawSelection() {
    if (!state) return;
    const {mask, grid, x, y, sourceCanvas} = state;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);
    context.fillStyle = '#d2f95680';
    const width = sourceCanvas.width;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const start = i;
      while ((i + 1) % width && mask[i + 1]) i++;
      context.fillRect(start % width * grid, Math.floor(start / width) * grid, (i - start + 1) * grid, grid);
    }
    if (document.activeElement === canvas) {
      context.lineWidth = 1;
      context.strokeStyle = '#141914';
      context.strokeRect(x * grid + 1.5, y * grid + 1.5, grid - 3, grid - 3);
      context.strokeStyle = '#ffffff';
      context.strokeRect(x * grid + .5, y * grid + .5, grid - 1, grid - 1);
    }
    undo.disabled = !state.history.length;
  }

  function showFrame() {
    const {frames, image, index} = state;
    const frame = original.checked ? null : frames[index];
    dots.getContext('2d').putImageData(frame ? new ImageData(frame.data, frame.width, frame.height) : image, 0, 0);
    display.clearRect(0, 0, preview.width, preview.height);
    display.imageSmoothingEnabled = false;
    display.drawImage(dots, 0, 0, preview.width, preview.height);
    get('counter').textContent = frame ? t('motion.counter', {index: index + 1, total: frames.length}) : '';
  }

  function playback() {
    clearTimeout(timer);
    const ready = state.frames.length > 0;
    play.disabled = step.disabled = !ready || original.checked;
    play.textContent = state.playing && !play.disabled ? text.pause : text.play;
    showFrame();
    if (state.playing && !play.disabled) {
      timer = setTimeout(() => {
        state.index = (state.index + 1) % state.frames.length;
        playback();
      }, 1000 / Number(fps.value));
    }
  }

  function rebuild() {
    clearTimeout(pending);
    pending = 0;
    const options = settings();
    try {
      state.frames = MotionTools.makeFrames(state.image, state.mask, options);
      status.textContent = text.info(options.frames, options.fps);
    } catch (error) {
      state.frames = [];
      status.textContent = error.message;
    }
    state.index %= state.frames.length || 1;
    for (const button of Object.values(actions)) if (button) button.disabled = !state.frames.length;
    playback();
  }

  for (const field of [effect, strength]) field.addEventListener('change', () => {
    if (state.automatic) {
      state.mask = MotionTools.suggestMask(state.image, effect.value, strength.value);
      drawSelection();
    }
    rebuild();
    if (state.automatic && !state.mask.includes(1)) status.textContent = text.empty;
  });
  for (const field of [count, fps]) field.addEventListener('change', rebuild);
  play.addEventListener('click', () => {
    state.playing = !state.playing;
    playback();
  });
  step.addEventListener('click', () => {
    state.playing = false;
    state.index = (state.index + 1) % state.frames.length;
    playback();
  });
  original.addEventListener('change', playback);

  function remember(previous) {
    state.automatic = false;
    state.history.push(previous);
    if (state.history.length > 40) state.history.shift();
  }

  function replaceMask(mask) {
    if (mask.every((v, i) => v === state.mask[i])) return;
    remember(state.mask);
    state.mask = mask;
    drawSelection();
    rebuild();
  }

  get('auto').addEventListener('click', () => {
    const mask = MotionTools.suggestMask(state.image, effect.value, strength.value);
    if (!mask.includes(1)) status.textContent = text.empty;
    else {
      replaceMask(mask);
      state.automatic = true;
      if (state.frames.length) status.textContent = text.info(state.frames.length, fps.value);
    }
  });
  get('grow').addEventListener('click', () => {
    replaceMask(MotionTools.growMask(state.mask, state.image.width, state.image.height, 1));
  });
  get('clear').addEventListener('click', () => replaceMask(new Uint8Array(state.mask.length)));
  undo.addEventListener('click', () => {
    state.automatic = false;
    state.mask = state.history.pop();
    drawSelection();
    rebuild();
  });

  function toolChanged() {
    size.closest('label').hidden = similar.checked;
    tolerance.closest('label').hidden = !similar.checked;
    get('help').textContent = similar.checked ? text.similar : text.paint;
  }
  for (const tool of document.querySelectorAll('[name="motion-tool"]')) tool.addEventListener('change', toolChanged);
  toolChanged();

  function pick(x, y, subtract) {
    const selected = MotionTools.selectSimilar(state.image, x, y, {tolerance: Number(tolerance.value)});
    const mask = state.mask.slice();
    for (let i = 0; i < mask.length; i++) if (selected[i]) mask[i] = subtract ? 0 : 1;
    replaceMask(mask);
  }

  function brush(x, y) {
    const {width, height} = state.image;
    const n = Number(size.value), offset = Math.floor((n - 1) / 2);
    const value = get('erase').checked ? 0 : 1;
    for (let row = Math.max(0, y - offset); row < Math.min(height, y - offset + n); row++) {
      for (let col = Math.max(0, x - offset); col < Math.min(width, x - offset + n); col++) {
        const i = row * width + col;
        if (state.mask[i] === value) continue;
        if (!stroke.changed) remember(state.mask.slice());
        stroke.changed = true;
        state.mask[i] = value;
      }
    }
  }

  function paint(x, y) {
    const dx = x - state.x, dy = y - state.y;
    const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
    for (let i = 1; i <= steps; i++) {
      brush(state.x + Math.round(dx * i / steps), state.y + Math.round(dy * i / steps));
    }
    state.x = x;
    state.y = y;
    drawSelection();
    if (stroke.changed && !pending) pending = setTimeout(rebuild, state.mask.length >= 4096 ? 90 : 32);
  }

  function finishStroke() {
    stroke = null;
    if (pending) rebuild();
  }

  function pointer(event) {
    if (!state || controls.disabled) return;
    const rect = canvas.getBoundingClientRect(), {width, height} = state.image;
    const x = Math.floor((event.clientX - rect.left) * width / rect.width);
    const y = Math.floor((event.clientY - rect.top) * height / rect.height);
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    if (event.type === 'pointerdown') {
      if (event.button !== 0 || stroke) return;
      state.x = x;
      state.y = y;
      if (similar.checked) return pick(x, y, event.shiftKey);
      stroke = {id: event.pointerId, changed: false};
      canvas.setPointerCapture(event.pointerId);
    }
    if (stroke?.id === event.pointerId) paint(x, y);
  }
  canvas.addEventListener('pointerdown', pointer);
  canvas.addEventListener('pointermove', pointer);
  canvas.addEventListener('lostpointercapture', event => {
    if (stroke?.id === event.pointerId) finishStroke();
  });
  canvas.addEventListener('focus', drawSelection);
  canvas.addEventListener('blur', drawSelection);
  canvas.addEventListener('keydown', event => {
    if (!state || controls.disabled || stroke) return;
    const {x, y, image} = state;
    if (event.key === ' ') {
      event.preventDefault();
      if (similar.checked) return pick(x, y, event.shiftKey);
      stroke = {changed: false};
      paint(x, y);
      finishStroke();
      return;
    }
    const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    state.x = Math.max(0, Math.min(image.width - 1, x + direction[0]));
    state.y = Math.max(0, Math.min(image.height - 1, y + direction[1]));
    drawSelection();
  });

  async function makeExport(job) {
    if (!scriptURL || typeof Worker === 'undefined' || location.protocol === 'file:') return encode(job);
    try { worker = new Worker(scriptURL); }
    catch { return encode(job); }
    const running = worker;
    try {
      return await new Promise((resolve, reject) => {
        running.onmessage = event => event.data ? resolve(event.data) : reject(new Error(text.failed));
        running.onerror = () => reject(new Error(text.failed));
        running.postMessage(job);
      });
    } finally {
      running.terminate();
      if (worker === running) worker = null;
    }
  }

  function frameCanvas({data, width, height}) {
    const frame = PixelTools.canvas(width, height);
    frame.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    return frame;
  }

  async function save(format) {
    finishStroke();
    if (!state?.frames.length || controls.disabled) return;
    const id = revision, {frames, image, encoded, mask} = state;
    const options = settings(), scale = Number(get('scale').value);
    const columns = frames.length >= 16 ? 8 : frames.length;
    const name = i => `frame-${String(i).padStart(3, '0')}.png`;
    controls.disabled = input.disabled = true;
    status.textContent = format === 'studio' ? text.sending : text.preparing;
    try {
      if (format === 'studio') {
        const files = frames.map((frame, i) => ({name: name(i), data: frameCanvas(frame).toDataURL('image/png').split(',')[1]}));
        const project = typeof activeProject === 'function' ? activeProject() : null;
        const entry = await projectAPI.saveStudio(project, text.label(files.length), files, options.fps,
          {...options, image: encoded, mask: mask.join('')});
        if (id === revision && dialog.open) projectAPI.openStudio(entry);
        return;
      }
      const entries = [];
      let blob;
      if (format === 'sheet' || format === 'zip') {
        const sources = frames.map(frameCanvas);
        if (format === 'zip') {
          for (const [i, source] of sources.entries()) {
            entries.push({name: name(i), blob: await PixelTools.toBlob(PixelTools.scaled(source, scale))});
            if (id !== revision) return;
          }
        }
        const sheet = PixelTools.packSheet(sources, columns, scale);
        blob = await PixelTools.toBlob(sheet);
        sheet.width = sheet.height = 0;
        if (id !== revision) return;
        entries.push({name: 'sheet.png', blob});
        const metadata = {...options, width: image.width * scale, height: image.height * scale, scale, columns};
        entries.push({name: 'motion.json', blob: new Blob([JSON.stringify(metadata, null, 2)], {type: 'application/json'})});
      }
      if (format !== 'sheet') blob = await makeExport({format, frames, scale, fps: options.fps, entries});
      if (id !== revision) return;
      PixelTools.download(blob, format === 'sheet' ? 'motion-sheet.png' : 'motion.' + format);
      status.textContent = text.saved;
    } catch (error) {
      if (id === revision) status.textContent = format === 'studio' && error.message ? error.message : text.failed;
    } finally {
      if (id === revision) controls.disabled = input.disabled = false;
    }
  }
  for (const [format, button] of Object.entries(actions)) button?.addEventListener('click', () => save(format));
})();
