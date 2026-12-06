// Copie les bibliothèques de lecture dans www/vendor (aucun téléchargement à l'exécution : tout marche hors ligne)
const fs = require('fs');
const path = require('path');
const nm = path.join(__dirname, '..', 'node_modules');
const out = path.join(__dirname, '..', 'www', 'vendor');
fs.mkdirSync(out, { recursive: true });

const files = [
  ['pdfjs-dist/build/pdf.min.mjs', 'pdf.min.mjs'],
  ['pdfjs-dist/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
  ['mammoth/mammoth.browser.min.js', 'mammoth.browser.min.js'],
  ['xlsx/dist/xlsx.full.min.js', 'xlsx.full.min.js'],
  ['jszip/dist/jszip.min.js', 'jszip.min.js'],
];
for (const [src, dst] of files) fs.copyFileSync(path.join(nm, src), path.join(out, dst));

for (const dir of ['cmaps', 'standard_fonts']) {
  fs.cpSync(path.join(nm, 'pdfjs-dist', dir), path.join(out, dir), { recursive: true });
}
console.log('Bibliothèques copiées dans www/vendor');
