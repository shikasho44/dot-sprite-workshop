'use strict';
const spriteLinkStatus = document.querySelector('#studio-handoff-status');

async function sendCandidateToStudio(button) {
  const card = button.closest('.tile');
  const link = card.querySelector('a[download]');
  button.disabled = true;
  spriteLinkStatus.textContent = t('studio.sending');
  try {
    await projectReady;
    const project = activeProject();
    // The save link may be enlarged; Studio always gets the original dots.
    const item = await spriteHandoff.pack(card.querySelector('img').src, link.download);
    const id = await projectAPI.saveStudio(project, t('history.candidate', {name: link.download}), [item], null);
    projectAPI.openStudio(id);
  } catch (error) {
    spriteLinkStatus.textContent = error.message;
    button.disabled = false;
  }
}

document.querySelector('#results').addEventListener('click', event => {
  const button = event.target.closest('[data-to-studio]');
  if (button) sendCandidateToStudio(button);
});

function receiveStudioImage() {
  try {
    const transfer = spriteHandoff.take('workshop');
    if (!transfer) return;
    const picker = document.querySelector('#reference-image');
    document.querySelector('input[name="mode"][value="reference"]').click();
    setReferenceFile(transfer.files[0]);
    spriteLinkStatus.textContent = t('studio.received');
    if (document.querySelector('#prompt').hidden) picker.focus();
    else document.querySelector('#prompt').focus();
  } catch (error) {
    spriteLinkStatus.textContent = error.message;
  }
}

window.addEventListener('pageshow', async () => {
  await WorkshopI18n.ready;
  document.querySelectorAll('[data-to-studio]:disabled').forEach(button => { button.disabled = false; });
  receiveStudioImage();
  if (activeProject()) showHistory();
});
