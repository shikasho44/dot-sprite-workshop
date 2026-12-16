const spriteLinkStatus = document.querySelector('#studio-handoff-status');

async function sendCandidateToStudio(button) {
  const card = button.closest('.tile');
  const link = card.querySelector('a[download]');
  button.disabled = true;
  spriteLinkStatus.textContent = 'Pixel Motion Studioへ渡しています…';
  try {
    await projectReady;
    const project = activeProject();
    // The save link may be enlarged; Studio always gets the original dots.
    const item = await spriteHandoff.pack(card.querySelector('img').src, link.download);
    await projectAPI.sendStudio(project, 'Studioへ渡した候補 · ' + link.download, [item], null);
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
    spriteLinkStatus.textContent = 'Pixel Motion StudioからPNGを受け取りました。';
    if (document.querySelector('#prompt').hidden) picker.focus();
    else document.querySelector('#prompt').focus();
  } catch (error) {
    spriteLinkStatus.textContent = error.message;
  }
}

window.addEventListener('pageshow', () => {
  document.querySelectorAll('[data-to-studio]:disabled').forEach(button => { button.disabled = false; });
  receiveStudioImage();
  if (activeProject()) showHistory();
});
