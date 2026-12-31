'use strict';

(() => {
  const find = id => document.getElementById(id);

  async function convert(image, size, palette) {
    await image.decode();
    const canvas = PixelTools.scaled(image, 1);
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return PixelTools.convertImage(pixels, {size, margin: 1, palette}).image;
  }

  async function examples() {
    const small = await convert(find('original'), 16);
    find('small').getContext('2d').putImageData(small, 0, 0);
    const palette = PixelTools.PRESETS.gameboy.colors.map(PixelTools.hexToRgb);
    const sheet = find('batch').getContext('2d');
    for (const [i, image] of document.querySelectorAll('.mini-sheet img').entries()) {
      const sprite = await convert(image, 32, palette);
      sheet.putImageData(sprite, (i % 2) * 36, Math.floor(i / 2) * 36);
    }
  }

  async function showWind() {
    const image = find('still');
    await image.decode();
    const context = find('wind').getContext('2d');
    function draw(shift) {
      context.clearRect(0, 0, 32, 32);
      for (let y = 0; y < 32; y++) {
        const offset = Math.round(shift * Math.max(0, 16 - y) / 12);
        context.drawImage(image, 0, y, 32, 1, offset, y, 32, 1);
      }
    }
    draw(2);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let timer;
    function play() {
      if (reduce.matches) return;
      clearInterval(timer);
      const frames = [1, 0, -1, -2, -1, 0, 1, 2];
      let i = 0;
      timer = setInterval(() => {
        if (reduce.matches || i === frames.length * 3) {
          clearInterval(timer);
          draw(2);
        } else draw(frames[i++ % frames.length]);
      }, 125);
    }
    const entry = document.querySelector('.animate');
    entry.addEventListener('pointerenter', play);
    entry.addEventListener('focus', play);
    play();
  }

  examples().catch(() => {
    for (const canvas of document.querySelectorAll('.single canvas, .batch canvas')) {
      canvas.closest('figure').hidden = true;
    }
  });
  showWind().catch(() => { find('wind').closest('figure').hidden = true; });
})();
