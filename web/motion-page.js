'use strict';

(() => {
  const error = document.querySelector('#receive-error');
  const sample = document.querySelector('#try-chest');
  const input = document.querySelector('#motion-input');
  if (typeof MotionTools === 'undefined') {
    error.textContent = '動きの道具を読み込めませんでした。';
    input.disabled = sample.disabled = true;
    return;
  }

  // Follow the same validation path as a manually chosen PNG.
  function receive(file) {
    const selection = new DataTransfer();
    selection.items.add(file);
    input.files = selection.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
  }

  input.addEventListener('change', () => { error.textContent = ''; });
  sample.addEventListener('click', async () => {
    if (input.disabled) return;
    sample.disabled = true;
    try {
      const chest = sample.querySelector('img');
      await chest.decode();
      const blob = await PixelTools.toBlob(PixelTools.scaled(chest, 1));
      document.querySelector('#motion-effect').value = 'wind';
      receive(new File([blob], 'chest.png', {type: 'image/png'}));
    } catch {
      error.textContent = '見本を開けませんでした。手元のPNGを選んでください。';
    } finally { sample.disabled = false; }
  });

  if (location.hash !== '#sprite-handoff') return;
  try {
    const transfer = spriteHandoff.take('motion');
    if (!transfer) throw new Error();
    receive(transfer.files[0]);
  } catch {
    error.textContent = '絵を受け取れませんでした。PNGを保存して、ここで開いてください。';
  }
})();
