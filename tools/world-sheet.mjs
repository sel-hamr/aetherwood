// Contact sheet: node tools/world-sheet.mjs <out.png> <columns> <picture> ...
import sharp from 'sharp';
const [out, columns, ...files] = process.argv.slice(2), across = Number(columns), w = Math.floor(1920 / across), h = Math.round((w * 9) / 16);
const parts = await Promise.all(files.map(async (f, i) => ({ input: await sharp(f).resize(w, h, { fit: 'cover' }).toBuffer(), left: (i % across) * w, top: Math.floor(i / across) * h })));
await sharp({ create: { width: w * across, height: h * Math.ceil(files.length / across), channels: 3, background: '#222' } }).composite(parts).png().toFile(out);
