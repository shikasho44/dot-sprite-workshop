'use strict';
const studioActions = document.createElement('nav');
studioActions.className = 'workshop-links';
const workshopHome = document.createElement('a');
// Studio normalizes bare "/" links to its own index.html.
workshopHome.href = '/#projects';
const sendWorkshop = document.createElement('button');
sendWorkshop.type = 'button';
const saveStudio = document.createElement('button');
saveStudio.type = 'button';
const studioLinkStatus = document.createElement('p');
studioLinkStatus.setAttribute('role', 'status');
studioActions.append(workshopHome, sendWorkshop, saveStudio, studioLinkStatus);
WorkshopI18n.ready.then(() => {
  studioActions.setAttribute('aria-label', WorkshopI18n.t('studio.links'));
  workshopHome.textContent = WorkshopI18n.t('studio.home');
  sendWorkshop.textContent = WorkshopI18n.t('studio.send');
  saveStudio.textContent = WorkshopI18n.t('studio.save');
  document.querySelector('.intro').after(studioActions);
});
let studioProject = projectAPI.remembered() || 1;

sendWorkshop.addEventListener('click', async () => {
  if (!frames[selected] || busy) {
    studioLinkStatus.textContent = WorkshopI18n.t('studio.choose');
    return;
  }
  sendWorkshop.disabled = true;
  try {
    const source = manifest ? outUrl(selected) : frames[selected].blob;
    const item = await spriteHandoff.pack(source, `studio-frame-${selected + 1}.png`);
    projectAPI.remember(studioProject);
    spriteHandoff.send('workshop', [item]);
  } catch (error) {
    studioLinkStatus.textContent = error.message;
    sendWorkshop.disabled = false;
  }
});

saveStudio.addEventListener('click', async () => {
  if (!frames.length || busy) {
    studioLinkStatus.textContent = WorkshopI18n.t('studio.wait');
    return;
  }
  saveStudio.disabled = true;
  studioLinkStatus.textContent = WorkshopI18n.t('studio.saving');
  try {
    const output = manifest && !dirty;
    const sources = frames.map((frame, index) => output ? outUrl(index) : frame.blob);
    const current = settings();
    const submitted = output ? {...current, mode: 'preserve', height: 0, background: 'keep',
      colors: 0, trim: false, hardAlpha: false, steady: false} : current;
    const selectedFrame = selected;
    const items = await Promise.all(sources.map((source, index) =>
      spriteHandoff.pack(source, `frame-${String(index).padStart(3, '0')}.png`)));
    await projectAPI.request('/projects/studio', {
      project: studioProject, title_kind: 'studio', label: WorkshopI18n.t('history.studio', {count: items.length}),
      files: items, fps: submitted.fps, selected: selectedFrame, settings: submitted,
    });
    studioLinkStatus.textContent = WorkshopI18n.t('studio.saved');
  } catch (error) {
    studioLinkStatus.textContent = error.message;
  } finally {
    saveStudio.disabled = false;
  }
});

function applyStudioSettings(saved, fps) {
  const defaults = {mode: 'preserve', background: 'keep', trim: false, hardAlpha: false,
    height: 0, colors: 0, steady: false};
  const values = {...defaults, ...saved, fps};
  for (const id of ['mode', 'background', 'height', 'colors', 'detail', 'despill', 'trim', 'hardAlpha',
    'steady', 'fps', 'keyColor', 'keyTolerance']) {
    const field = $(id);
    if (!field || values[id] == null) continue;
    if (field.type === 'checkbox') field.checked = values[id] === true;
    else if (field.tagName !== 'SELECT' || [...field.options].some(option => option.value === String(values[id]))) {
      field.value = id === 'height' && !values[id] ? '' : values[id];
    }
  }
  for (const id of ['mode', 'background']) $(id).dispatchEvent(new Event('change', {bubbles: true}));
}

window.addEventListener('pageshow', async () => {
  await WorkshopI18n.ready;
  sendWorkshop.disabled = false;
  try {
    const match = location.hash.match(/^#project-entry-([1-9]\d{0,17})$/);
    let handoff;
    if (match) {
      const entry = await projectAPI.entry(match[1]);
      if (entry.kind !== 'studio') throw new Error(WorkshopI18n.t('studio.sequence'));
      studioProject = entry.project;
      projectAPI.remember(studioProject);
      handoff = {...entry.data, files: projectAPI.files(entry.data.files)};
    } else {
      handoff = spriteHandoff.take('studio');
    }
    if (!handoff) return;
    applyStudioSettings(handoff.settings, handoff.fps);
    await addFiles(handoff.files, true);
    markDirty();
    if (frames.length === handoff.files.length) {
      if (handoff.selected) select(handoff.selected);
      studioLinkStatus.textContent = WorkshopI18n.t('studio.opened', {count: frames.length});
    }
  } catch (error) {
    studioLinkStatus.textContent = error.message;
  }
});
