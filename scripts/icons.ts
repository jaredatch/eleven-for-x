// Draws Eleven's icon: a white pixel-font "11" on a black square, on a 16x16 cell grid so every
// size is the same drawing with whole-pixel edges (one cell is 1px at 16, 8px at 128).
// Writes assets/icon.svg (the source for store artwork) and src/icons/icon-<size>.png.
//   node scripts/icons.ts

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const GRID = 16;
/** Whole multiples of the grid: toolbar (16, 32, 64), extensions page (48, 96), stores (128). */
const SIZES = [16, 32, 48, 64, 96, 128];
const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];

/** One "1", five cells wide: a three-step flag, a two-cell stem and a full-width foot. */
const ONE = [
  '..XX.',
  '.XXX.',
  'XXXX.',
  '..XX.',
  '..XX.',
  '..XX.',
  '..XX.',
  '..XX.',
  '..XX.',
  'XXXXX',
];
/** Left edge of each "1": the pair is 12 cells wide (5 + 2 + 5), centred. */
const COLUMNS = [2, 9];
const TOP = (GRID - ONE.length) / 2;

/** The cells that are white, as [column, row]. */
function cells(): Array<[number, number]> {
  const on: Array<[number, number]> = [];
  for (const left of COLUMNS) {
    ONE.forEach((row, r) => {
      [...row].forEach((cell, c) => {
        if (cell === 'X') on.push([left + c, TOP + r]);
      });
    });
  }
  return on;
}

function svg(): string {
  const rects = cells()
    .map(([x, y]) => `<rect x="${x}" y="${y}" width="1" height="1"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID} ${GRID}" shape-rendering="crispEdges">\n  <rect width="${GRID}" height="${GRID}" fill="#000"/>\n  <g fill="#fff">${rects}</g>\n</svg>\n`;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** An 8-bit RGB PNG of the icon at `size` pixels. */
function png(size: number): Buffer {
  const scale = size / GRID;
  const white = new Set(cells().map(([x, y]) => y * GRID + x));
  const stride = 1 + size * 3; // each row starts with its filter byte (0: none)
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = Math.floor(y / scale) * GRID + Math.floor(x / scale);
      raw.set(white.has(cell) ? WHITE : BLACK, y * stride + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ]);
}

writeFileSync('assets/icon.svg', svg());
for (const size of SIZES) writeFileSync(`src/icons/icon-${size}.png`, png(size));
console.log(`icon: assets/icon.svg, src/icons/icon-{${SIZES.join(',')}}.png`);
