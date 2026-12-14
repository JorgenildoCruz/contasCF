const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dest = path.join(root, 'android-web');
async function copy(source, target = source) {
  const file = path.join(dest, target);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.copyFile(path.join(root, source), file);
}
async function main() {
  await fs.mkdir(dest, { recursive: true });
  for (const name of ['index.html', 'style.css', 'app.js', 'ordering.js', 'receipt-math.js', 'assets/icon.jpeg'])
    await copy(path.join('renderer', name), name);
  for (const name of ['accounting', 'parameter-validation', 'secret-format', 'transfer-format', 'transfer-secrets-web', 'web-storage', 'reports-core', 'statement-parser', 'statement-core', 'annual-core', 'annual-xlsx'])
    await copy(path.join('lib', `${name}.js`), path.join('lib', `${name}.js`));
  for (const name of ['S-24_T.pdf', 'S-26_T.pdf', 'S-44_T.pdf'])
    await copy(path.join('Modelo', name), path.join('Modelo', name));
  await copy('node_modules/pdf-lib/dist/pdf-lib.min.js', 'vendor/pdf-lib.min.js');
  await copy('node_modules/@cantoo/pdf-lib/dist/pdf-lib.min.js', 'vendor/cantoo.min.js');
  await copy('node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'vendor/pdf.mjs');
  await copy('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'vendor/pdf.worker.mjs');
  await copy('node_modules/exceljs/dist/exceljs.min.js', 'vendor/exceljs.min.js');
  await copy('node_modules/jszip/dist/jszip.min.js', 'vendor/jszip.min.js');
  await copy('android-build/mobile.js', 'mobile.js');
  await copy('android-build/archive-names.js', 'archive-names.js');
  await copy('android-build/mobile.css', 'mobile.css');
  let html = await fs.readFile(path.join(dest, 'index.html'), 'utf8');
  html = html.replace('<link rel="stylesheet" href="style.css">', '<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="mobile.css">');
  html = html.replace('<script src="app.js"></script>', `<script src="vendor/cantoo.min.js"></script>
  <script>globalThis.CantooPDFLib = globalThis.PDFLib;</script>
  <script src="vendor/pdf-lib.min.js"></script>
  <script src="lib/accounting.js"></script><script src="lib/secret-format.js"></script>
  <script src="lib/parameter-validation.js"></script><script src="lib/transfer-format.js"></script>
  <script src="lib/transfer-secrets-web.js"></script><script src="lib/web-storage.js"></script>
  <script src="lib/reports-core.js"></script><script src="lib/statement-parser.js"></script>
  <script src="lib/statement-core.js"></script><script src="vendor/exceljs.min.js"></script><script src="vendor/jszip.min.js"></script>
  <script src="lib/annual-core.js"></script><script src="lib/annual-xlsx.js"></script>
  <script src="archive-names.js"></script><script src="mobile.js"></script><script src="app.js"></script>`);
  await fs.writeFile(path.join(dest, 'index.html'), html);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
