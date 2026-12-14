const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const PDFLib = require('pdf-lib');
const { blank } = require('../lib/storage');
const desktop = require('../lib/reports');

test('geração compartilhada produz os formulários no ambiente web sem APIs Node', async () => {
  const context = vm.createContext({ atob, btoa, Uint8Array, setTimeout, clearTimeout, TextEncoder, TextDecoder });
  for (const file of ['node_modules/pdf-lib/dist/pdf-lib.min.js', 'renderer/receipt-math.js', 'renderer/ordering.js', 'lib/accounting.js', 'lib/reports-core.js'])
    vm.runInContext(await fs.readFile(path.join(__dirname, '..', file), 'utf8'), context);
  const templatesDir = path.join(__dirname, '..', 'Modelo');
  const load = name => fs.readFile(path.join(templatesDir, name));
  const data = blank();
  data.entries.push({ id: '1', date: '2026-12-01', type: 'income', account: 'bank', amount: 12500,
    document: '1', description: 'Doação', category: 'Donativos', receipts: [] });
  const webReport = await PDFLib.PDFDocument.load(await context.reportCore.monthlyReport(data, '2026-12', load));
  const desktopReport = await PDFLib.PDFDocument.load(await desktop.monthlyReport(data, '2026-12', templatesDir));
  assert.equal(webReport.getForm().getTextField('901_20_S44TotalRec').getText(),
    desktopReport.getForm().getTextField('901_20_S44TotalRec').getText());
  const webSheet = await PDFLib.PDFDocument.load(await context.reportCore.sheet(data, '2026-12', load, false));
  assert.equal(webSheet.getForm().getTextField('900_59_Text').getText(), 'Doação');
  const receipt = { date: '2026-12-01', description: 'Doação', amount: 12500, type: 'income' };
  assert.equal((await PDFLib.PDFDocument.load(await context.reportCore.receiptPdf(receipt, load))).getPageCount(), 1);
  const outputs = await context.reportCore.buildMonth(data, '2026-12', load, false);
  assert.deepEqual(Array.from(outputs, entry => entry[0]), ['01-S-26-2026-12-Folha de Contas.pdf', '02-S-44-2026-12-Relatório Mensal.pdf']);
});
