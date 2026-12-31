'use strict';
const projectSelect = document.querySelector('#project-select');
const projectCreate = document.querySelector('#project-create');
const projectList = document.querySelector('#project-history');
const projectStatus = document.querySelector('#project-status');
const projectMore = document.querySelector('#project-more');
let historyCursor = null;
let historyRevision = 0;

function activeProject() {
  return Number(projectSelect.value) || null;
}

async function loadProjects(preferred) {
  const projects = await projectAPI.request('/projects');
  const wanted = preferred || projectAPI.remembered();
  projectSelect.replaceChildren(...projects.map(project => new Option(
    project.id === 1 ? t('history.default') : project.name, project.id)));
  projectSelect.value = String(projects.some(project => project.id === wanted) ? wanted : projects[0].id);
  projectAPI.remember(activeProject());
}

function entryButton(name, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.disabled = submit.disabled;
  button.onclick = async () => {
    if (submit.disabled) return;
    button.disabled = true;
    try { await handler(); } catch (error) { projectStatus.textContent = error.message; }
    finally { button.disabled = submit.disabled; }
  };
  return button;
}

function historyLabel(entry) {
  const title = entry.title;
  if (!title) return entry.label;
  if (title.kind === 'studio') return t('history.studio', title);
  if (title.kind === 'motion') return t('history.motion', title);
  if (title.kind === 'candidate') return t('history.candidate', title);
  if (title.kind !== 'generation') return entry.label;
  let name = title.prompt || t('history.preview');
  const model = title.model === 'compare' ? t('history.compare') : modelName(title.model);
  if (title.model !== 'reference') name = t('history.model', {name, model});
  if (title.edited) name = t('history.edited', {name});
  if (title.variation) name = t('history.variation', {name});
  return title.batch ? t('history.batch', {name}) : name;
}

function renderHistoryItem(entry) {
  const item = document.createElement('li');
  const title = document.createElement('strong');
  title.textContent = entry.label = historyLabel(entry);
  const time = document.createElement('time');
  time.dateTime = entry.created;
  time.textContent = WorkshopI18n.date(new Date(entry.created));
  const actions = document.createElement('span');
  if (entry.kind === 'studio') {
    actions.append(entryButton(t('project.reopenStudio'), () => projectAPI.openStudio(entry.id)));
    if (entry.has_motion) actions.append(entryButton(t('project.selection'), async () => {
      const stored = await projectAPI.entry(entry.id);
      if (stored.project !== activeProject() || submit.disabled) return;
      await restoreMotion(stored.data.motion);
    }));
  } else {
    actions.append(entryButton(t('project.reopen'), async () => {
      const stored = await projectAPI.entry(entry.id);
      if (stored.project !== activeProject() || submit.disabled) return;
      restoreGeneration(stored.data, stored.id);
      projectStatus.textContent = t('project.opened');
      document.querySelector('#results-title').focus();
    }));
    if (entry.model && entry.model !== 'reference') actions.append(entryButton(t('project.repeat'), async () => {
      const stored = await projectAPI.entry(entry.id);
      if (stored.project !== activeProject() || submit.disabled) return;
      document.querySelector('#results-title').focus();
      await repeatGeneration(stored.data);
    }));
  }
  const path = '/projects/entries/' + entry.id;
  actions.append(entryButton(t('project.rename'), async () => {
    const label = window.prompt(t('error.rename'), entry.label);
    if (label === null) return;
    await projectAPI.request(path + '/rename', {label, created: entry.created});
    title.textContent = entry.label = label.trim();
    projectStatus.textContent = t('project.renamed');
  }), entryButton(t('project.delete'), async () => {
    if (!window.confirm(t('project.confirm', {label: entry.label}))) return;
    await projectAPI.request(path + '/delete', {created: entry.created});
    const next = item.nextElementSibling || item.previousElementSibling;
    item.remove();
    projectStatus.textContent = t('project.deleted');
    (next?.querySelector('button') || document.querySelector('#projects summary')).focus();
  }));
  const description = document.createElement('span');
  description.append(title, time);
  item.append(description, actions);
  return item;
}

async function refreshHistory(append = false) {
  const project = activeProject();
  if (!project) return;
  const revision = ++historyRevision;
  const cursor = append ? historyCursor : null;
  if (!append) projectList.replaceChildren();
  projectMore.hidden = true;
  const url = '/projects/' + project + '/history' + (cursor ? '?before=' + cursor : '');
  const data = await projectAPI.request(url);
  if (revision !== historyRevision) return;
  historyCursor = data.before;
  projectList.append(...data.entries.map(renderHistoryItem));
  projectMore.hidden = !data.before;
  projectStatus.textContent = projectList.childElementCount ? '' : t('project.empty');
}

async function showHistory(append = false) {
  try { await refreshHistory(append); }
  catch (error) { projectStatus.textContent = error.message; }
}

const projectReady = WorkshopI18n.ready.then(() => loadProjects()).then(() => showHistory()).catch(error => {
  projectStatus.textContent = error.message;
});

projectSelect.addEventListener('change', () => {
  projectAPI.remember(activeProject());
  showHistory();
});

projectCreate.addEventListener('submit', async event => {
  event.preventDefault();
  const name = document.querySelector('#project-name');
  const button = projectCreate.querySelector('button');
  button.disabled = true;
  try {
    const {id} = await projectAPI.request('/projects', {name: name.value});
    await loadProjects(id);
    name.value = '';
    await showHistory();
    projectSelect.focus();
  } catch (error) { projectStatus.textContent = error.message; }
  finally { button.disabled = false; }
});
projectMore.addEventListener('click', () => showHistory(true));
