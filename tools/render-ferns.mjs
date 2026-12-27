// Draws the frost ferns that grow over the lens in a blizzard into public/render/ferns.webp:  node tools/render-ferns.mjs
// Red is the ice itself, green tells how early a part appears, blue is the thin film between the ferns.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

/** Runs in a page, for its canvas. Every branch leaves its stem at about sixty degrees, as ice crystals do. */
async function draw() {
  const WIDTH = 1280, HEIGHT = 720, STEMS = 74;
  const sheet = new OffscreenCanvas(WIDTH, HEIGHT), ink = sheet.getContext('2d', { willReadFrequently: true });
  let state = 20117;
  const roll = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
  ink.fillStyle = '#000'; ink.fillRect(0, 0, WIDTH, HEIGHT);
  ink.globalCompositeOperation = 'lighten'; ink.lineCap = 'round';

  const stem = (x, y, way, length, width, from, to, depth) => {
    const steps = Math.max(3, Math.round(length / 5.5)), step = length / steps, curl = (roll() - 0.5) * (depth ? 0.7 : 1.9) / steps;
    for (let i = 0; i < steps; i++) {
      const t = i / steps, w = width * (1 - t * 0.85), late = from + (to - from) * t, nx = x + Math.cos(way) * step, ny = y + Math.sin(way) * step;
      ink.strokeStyle = `rgb(${Math.round(255 * (0.3 + 0.7 * (1 - t)) * [1, 0.8, 0.5][depth])},${Math.round(255 * (1 - late))},0)`;
      ink.lineWidth = w; ink.beginPath(); ink.moveTo(x, y); ink.lineTo(nx, ny); ink.stroke();
      x = nx; y = ny; way += curl + (roll() - 0.5) * 0.05;
      if (depth > 1 || (depth === 0 && i % 2) || length < 9) continue;
      const twig = length * (depth ? 0.34 : 0.42) * (1 - t) ** 0.7 * (0.55 + roll() * 0.7) * Math.min(1, 0.4 + t * 4);
      for (const side of [-1, 1]) stem(x, y, way + side * (0.95 + roll() * 0.2), twig, Math.max(1.1, w * 0.62), late, Math.min(1, late + (twig / 260) * 0.8), depth + 1);
    }
  };
  // Long ferns from the corners, shorter ones along the edges.
  for (let i = 0; i < STEMS; i++) {
    const p = (i + roll() * 0.9) / STEMS * 2 * (WIDTH + HEIGHT), onTop = p < WIDTH, onRight = !onTop && p < WIDTH + HEIGHT, below = !onTop && !onRight && p < 2 * WIDTH + HEIGHT;
    const x = onTop ? p : onRight ? WIDTH : below ? p - WIDTH - HEIGHT : 0, y = onTop ? 0 : onRight ? p - WIDTH : below ? HEIGHT : p - 2 * WIDTH - HEIGHT;
    const corner = Math.min(1, Math.hypot(Math.min(x, WIDTH - x), Math.min(y, HEIGHT - y)) / 420), inward = Math.atan2(HEIGHT / 2 - y, WIDTH / 2 - x), straight = onTop ? Math.PI / 2 : onRight ? Math.PI : below ? -Math.PI / 2 : 0;
    const turn = Math.atan2(Math.sin(inward - straight), Math.cos(inward - straight));
    const length = (0.35 + roll() * 0.65) * (330 - 200 * corner), start = roll() * 0.25;
    stem(x, y, straight + turn * 0.6 + (roll() - 0.5) * 1.3, length, 5, start, Math.min(1, start + 0.35 + length / 500), 0);
  }
  // The film: the ferns, spread out softly, and thicker towards the edges.
  const film = new OffscreenCanvas(WIDTH, HEIGHT), haze = film.getContext('2d', { willReadFrequently: true });
  haze.filter = 'blur(16px) brightness(2.1)'; haze.drawImage(sheet, 0, 0); haze.filter = 'none';
  haze.globalCompositeOperation = 'multiply'; haze.fillStyle = '#f00'; haze.fillRect(0, 0, WIDTH, HEIGHT);
  const from = haze.getImageData(0, 0, WIDTH, HEIGHT).data, picture = ink.getImageData(0, 0, WIDTH, HEIGHT), to = picture.data;
  for (let i = 0; i < to.length; i += 4) {
    const px = (i / 4) % WIDTH / WIDTH - 0.5, py = Math.floor(i / 4 / WIDTH) / HEIGHT - 0.5, edge = Math.min(1, Math.max(0, (Math.max(Math.abs(px), Math.abs(py)) - 0.34) / 0.16));
    to[i + 2] = Math.min(255, from[i] * (0.45 + 0.55 * edge) + edge * edge * 90);
  }
  ink.putImageData(picture, 0, 0);
  return Array.from(new Uint8Array(await (await sheet.convertToBlob()).arrayBuffer()));
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const picture = Buffer.from(await (await browser.newPage()).evaluate(draw));
  mkdirSync('public/render', { recursive: true });
  await sharp(picture).removeAlpha().webp({ quality: 88 }).toFile('public/render/ferns.webp');
} finally { await browser.close(); }
