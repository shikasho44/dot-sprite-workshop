'use strict';

const batchMode = (() => {
  const topics = document.querySelector('#batch-topics');
  const common = document.querySelector('#batch-common');
  const controls = document.querySelector('#batch-actions');
  const stop = document.querySelector('#batch-stop');
  const count = document.querySelector('#batch-count');
  const first = document.querySelector('#batch-first');
  const clear = document.querySelector('#batch-clear');
  const back = document.querySelector('#batch-back');
  let latest = null;
  let stopping = false;

  function readTopics() {
    const titles = [...new Set(topics.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
    if (!titles.length || titles.length > 30) throw new Error(t('batch.range'));
    const suffix = common.value.trim();
    return titles.map((title, index) => {
      // The translator reads the subject and the shared description separately.
      const comma = /[\u3040-\u30ff\u3400-\u9fff]/.test(title + suffix) ? '\u3001' : ', ';
      const prompt = suffix ? title + comma + suffix : title;
      if ([...prompt].length > 200) {
        throw new Error(t('batch.long', {index: index + 1}));
      }
      return {title, prompt, index};
    });
  }

  function filename(index, english) {
    const slug = english.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32) || 'sprite';
    return `${String(index + 1).padStart(2, '0')}-${slug}`;
  }

  function updateSelection() {
    const selected = controls.hidden ? null : shownTiles().length;
    saveZip.disabled = savingZip || selected === 0;
    saveSheet.disabled = savingSheet || selected === 0;
    if (controls.hidden) return;
    count.textContent = t('batch.selected', {count: selected});
    clear.disabled = !selected;
    first.disabled = !results.querySelector('.tile');
  }

  function setVisible(visible) {
    controls.hidden = !visible;
    back.hidden = visible || !latest;
    saveZip.textContent = visible ? t('batch.zip') : t('save.zip');
    updateSelection();
  }

  function resume() {
    if (!latest || submit.disabled || latest === currentView) return;
    document.querySelector('input[name="mode"][value="batch"]').checked = true;
    syncGenerator();
    show(latest);
  }

  function parentOf(input) {
    if (input?.parent && latest?.entries.get(input.parent)?.includes(input.data)) return latest;
    return null;
  }

  function show(view) {
    currentView = view;
    translation.hidden = variationSource.hidden = true;
    resultSeed.replaceChildren();
    resultOptions.hidden = closenessField.hidden = view.model !== 'pixelart-50m';
    results.className = 'batch-results';
    results.replaceChildren(...view.groups);
    status.textContent = view.summary;
    status.classList.toggle('error', !!view.error);
    setVisible(true);
    applySaveScale();
    for (const button of results.querySelectorAll('[data-generates]')) button.disabled = submit.disabled;
  }

  function successGroup(item, data) {
    const english = data.translation || item.prompt;
    const tiles = batchTiles(data, data, item.prompt, filename(item.index, english));
    tiles.forEach((node, index) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.setAttribute('aria-label', t('batch.choose', {title: item.title, index: index + 1}));
      const preview = node.querySelector('.preview');
      preview.replaceWith(label);
      label.className = 'batch-choice preview';
      label.append(box, preview.querySelector('img'));
    });
    const group = resultGroup(item.title, english, tiles);
    const control = seedControl(data.seed, () => selectSource(data.model, item.prompt));
    group.querySelector('p').after(control);
    return group;
  }

  function failureGroup(view, item, reason) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.disabled = true;
    retry.dataset.generates = '';
    retry.textContent = t('batch.retry');
    retry.addEventListener('click', () => run(view, [item]));
    const group = resultGroup(item.title, reason, [retry]);
    group.classList.add('batch-failure');
    return group;
  }

  function beforeLeave(event) {
    event.preventDefault();
    event.returnValue = true;
  }

  async function run(view, items) {
    if (submit.disabled) return;
    setBusy(true);
    stopping = stop.disabled = stop.hidden = false;
    status.classList.remove('error');
    window.addEventListener('beforeunload', beforeLeave);
    let offline = false;
    let warning = '';
    try {
      await projectReady;
      view.project ??= activeProject();
      for (const item of items) {
        status.textContent = t('batch.progress', {total: view.total, index: item.index + 1, title: item.title});
        let group, data;
        try {
          data = await projectAPI.request('/generate', {
            prompt: item.prompt, model: view.model, project: view.project || undefined, batch: view.batch,
          });
        } catch (error) {
          offline = error instanceof TypeError;
          group = failureGroup(view, item, offline ? t('app.disconnected') : error.message);
        }
        if (data) {
          if (data.history_error) warning = data.history_error;
          if (data.history_id) view.entries.set(data.history_id, data.images);
          group = successGroup(item, data);
        }
        const previous = view.groups[item.index];
        if (previous) previous.replaceWith(group);
        else results.append(group);
        view.groups[item.index] = group;
        applySaveScale(group);
        updateSelection();
        if (offline || stopping) break;
      }
      const failed = view.groups.filter(group => group.classList.contains('batch-failure')).length;
      const completed = view.groups.length - failed;
      view.error = offline || failed > 0;
      if (offline) view.summary = t('app.disconnected');
      else if (stopping) view.summary = t('batch.stopped', {total: view.total, completed});
      else if (failed) view.summary = t('batch.failure', {completed, failed});
      else view.summary = t('batch.done', {total: view.total, completed});
      status.textContent = view.summary;
      status.classList.toggle('error', view.error);
      stop.hidden = true;
      if (!offline && view.project === activeProject()) await showHistory();
      if (warning) projectStatus.textContent = warning;
    } finally {
      window.removeEventListener('beforeunload', beforeLeave);
      stop.hidden = true;
      setBusy(false);
    }
  }

  function start(model) {
    let items;
    try { items = readTopics(); } catch (error) {
      generationError(error);
      topics.focus();
      return;
    }
    const view = {model, groups: [], entries: new Map(), batch: crypto.randomUUID(), total: items.length, summary: ''};
    latest = view;
    show(view);
    document.querySelector('#results-title').focus();
    return run(view, items);
  }

  back.addEventListener('click', () => {
    resume();
    document.querySelector('#results-title').focus();
  });
  stop.addEventListener('click', () => {
    stop.disabled = stopping = true;
    status.textContent = t('batch.stopping');
  });
  first.addEventListener('click', () => {
    for (const box of results.querySelectorAll('.tile:first-child input')) box.checked = true;
    updateSelection();
  });
  clear.addEventListener('click', () => {
    for (const box of results.querySelectorAll('.tile input')) box.checked = false;
    updateSelection();
  });
  results.addEventListener('change', updateSelection);
  return {start, resume, parentOf, setVisible, updateSelection};
})();
