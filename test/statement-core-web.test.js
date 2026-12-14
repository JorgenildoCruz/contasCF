const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { PDFDocument } = require('@cantoo/pdf-lib');
const { PDFDocument: RegularPDFDocument } = require('pdf-lib');

test('desbloqueia PDF protegido usando o núcleo web do extrato', async () => {
  const context = vm.createContext({ atob, btoa, Uint8Array, setTimeout, clearTimeout, TextEncoder, TextDecoder, crypto: webcrypto });
  const load = async name => vm.runInContext(await fs.readFile(path.join(__dirname, '..', name), 'utf8'), context);
  await load('node_modules/@cantoo/pdf-lib/dist/pdf-lib.min.js');
  vm.runInContext('globalThis.CantooPDFLib = globalThis.PDFLib', context);
  for (const file of ['node_modules/pdf-lib/dist/pdf-lib.min.js', 'lib/statement-parser.js', 'lib/statement-core.js']) await load(file);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const statement = context.statementCore.create(async () => pdfjs);
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('Conta mensal');
  pdf.encrypt({ userPassword: 'senha', ownerPassword: 'proprietario' });
  const attachment = { name: 'documento.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  assert.equal((await statement.inspectPdf(attachment)).needsPassword, true);
  await assert.rejects(statement.unlockPdf(attachment, 'errada'), /senha correta/);
  const result = await statement.unlockPdf(attachment, 'senha');
  assert.equal((await RegularPDFDocument.load(Buffer.from(result.data, 'base64'))).getPageCount(), 1);
  assert.equal((await statement.inspectPdf(result)).needsPassword, false);
});
