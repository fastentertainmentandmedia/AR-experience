#!/usr/bin/env node
// Сжимает файл в .br и .gz (Node zlib, без внешних зависимостей).
// Usage: node scripts/brotli-file.js <input> <output.br> [output.gz]

const fs = require('fs');
const zlib = require('zlib');

const [, , input, brOut, gzOut] = process.argv;
if (!input || !brOut) {
  console.error('Usage: node brotli-file.js <input> <output.br> [output.gz]');
  process.exit(1);
}

const source = fs.readFileSync(input);

const br = zlib.brotliCompressSync(source, {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
    [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length,
  },
});
fs.writeFileSync(brOut, br);

let gzSize = null;
if (gzOut) {
  const gz = zlib.gzipSync(source, { level: 9 });
  fs.writeFileSync(gzOut, gz);
  gzSize = gz.length;
}

const fmt = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(
  `${input}: ${fmt(source.length)} -> br ${fmt(br.length)}` +
    (gzSize !== null ? `, gz ${fmt(gzSize)}` : '')
);
