'use strict';

(async () => {
  await WorkshopI18n.ready;
  const error = document.querySelector('#receive-error');
  const samples = document.querySelectorAll('[data-sample]');
  const input = document.querySelector('#motion-input');
  if (typeof MotionTools === 'undefined') {
    error.textContent = t('motion.unavailable');
    input.disabled = true;
    for (const sample of samples) sample.disabled = true;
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
  for (const sample of samples) {
    sample.addEventListener('click', async () => {
      if (input.disabled) return;
      try {
        const image = sample.querySelector('img');
        await image.decode();
        const blob = await PixelTools.toBlob(PixelTools.scaled(image, 1));
        document.querySelector('#motion-effect').value = sample.dataset.sample;
        receive(new File([blob], 'sample.png', {type: 'image/png'}));
      } catch {
        error.textContent = t('motion.sampleError');
      }
    });
  }

  if (location.hash !== '#sprite-handoff') return;
  try {
    const transfer = spriteHandoff.take('motion');
    if (!transfer) throw new Error();
    receive(transfer.files[0]);
  } catch {
    error.textContent = t('motion.receiveError');
  }
})();
