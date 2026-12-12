const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { PDFDocument, PDFName, decodePDFRawStream } = require('pdf-lib');
const { blank, blankParameters, saveMonth, loadMonth, previousMonth, saveParameters, loadParameters } = require('../lib/storage');
const { summary, validateMonth } = require('../lib/accounting');
const { sheet, monthlyReport, receiptPdf, attachmentPdf, exportMonth } = require('../lib/reports');
const { sortEntries } = require('../renderer/ordering');

const templates = path.join(__dirname, '..', 'Modelo');
const entry = (overrides = {}) => ({ id: '1', date: '2026-12-11', type: 'expense', document: 'pix-10', description: 'Material', category: 'Manutenção', account: 'bank', amount: 123456, reserveUsed: 0, receipts: [], ...overrides });
test('lista e S-26 compartilham ordem por data, tipo e documento', async () => {
  const data = blank();
  data.entries = [
    entry({ id: 'a', type: 'expense', document: '1', description: 'Despesa 1' }),
    entry({ id: 'b', type: 'transfer', document: '2', description: 'Transferencia 2', destination: 'other' }),
    entry({ id: 'c', type: 'income', document: '10', description: 'Receita 10' }),
    entry({ id: 'd', type: 'income', document: '2', description: 'Receita 2' }),
    entry({ id: 'e', date: '2026-12-10', type: 'expense', document: '99', description: 'Dia anterior' }),
    entry({ id: 'f', type: 'expense', document: '10', description: 'Despesa 10' }),
    entry({ id: 'g', type: 'transfer', document: '1', description: 'Transferencia 1', destination: 'other' }),
    entry({ id: 'h', date: '2026-12-12', type: 'income', document: '1', description: 'Dia seguinte' })
  ];
  const order = sortEntries(data.entries).map(e => e.description);
  assert.deepEqual(order, ['Dia anterior', 'Receita 2', 'Receita 10', 'Transferencia 1', 'Transferencia 2', 'Despesa 1', 'Despesa 10', 'Dia seguinte']);
  const document = await PDFDocument.load(await sheet(data, '2026-12', templates, false));
  assert.deepEqual(order.map((_, i) => document.getForm().getTextField(`900_${59 + i}_Text`).getText()), order);
  assert.equal(data.entries[0].description, 'Despesa 1');
});
test('cálculo preserva transferências, categorias e reserva em centavos', () => {
  const data = blank();
  data.opening = { donations: 100000, bank: 200000, other: 50000 };
  data.reserveOpening = 50000; data.reserveMovements = [{ id: 'm1', type: 'increase', date: '2026-12-01', description: 'Reserva', amount: 20000 }];
  data.entries = [
    entry({ type: 'transfer', account: 'donations', destination: 'bank', amount: 60000, category: '' }),
    entry({ id: '2', reserveUsed: 30000 }),
    entry({ id: '3', type: 'income', account: 'other', category: 'Contribuição', amount: 1234 })
  ];
  validateMonth('2026-12', data);
  const result = summary(data);
  assert.deepEqual(result.closing, { donations: 40000, bank: 136544, other: 51234 });
  assert.equal(result.total, 227778);
  assert.equal(result.reserve, 40000);
  assert.equal(result.categories.income['Contribuição'], 1234);
  assert.equal(result.categories.expense['Manutenção'], 123456);
});
test('validação impede reserva negativa e transferência para a mesma conta', () => {
  const data = blank();
  data.entries = [entry({ reserveUsed: 1 })];
  assert.throws(() => validateMonth('2026-12', data), /reserva/);
  data.entries = [entry({ type: 'transfer', destination: 'bank' })];
  assert.throws(() => validateMonth('2026-12', data), /inválidos/);
});
test('reserva soma ajustes manuais e baixas de despesas sem duplicação', () => {
  const data = blank();
  data.reserveOpening = 10000;
  data.reserveMovements = [
    { id: 'a', type: 'increase', date: '2026-12-01', description: 'Provisão', amount: 3000 },
    { id: 'b', type: 'decrease', date: '2026-12-02', description: 'Ajuste', amount: 2000 }
  ];
  data.entries = [entry({ reserveUsed: 4000 })];
  validateMonth('2026-12', data);
  assert.equal(summary(data).reserve, 7000);
  data.reserveMovements[1].amount = 20000;
  assert.throws(() => validateMonth('2026-12', data), /reserva/);
});
test('grava e recupera mês no caminho especificado', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const data = blank(); data.entries = [entry()];
  await saveMonth(root, '2026-12', data);
  await saveMonth(root, '2026-12', data);
  assert.deepEqual((await loadMonth(root, '2026-12')).data, data);
  await fs.access(path.join(root, 'Dados', '2026', '12', '202612.json'));
  assert.equal(previousMonth('2026-01'), '2025-12');
});
test('grava parâmetros compartilhados e valida letras', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-parameters-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const parameters = blankParameters();
  parameters.congregation = 'Comissão Central';
  parameters.categories.expense.push({ id: '1', description: 'Energia', letter: 'E' });
  await saveParameters(root, parameters);
  assert.deepEqual((await loadParameters(root)).data, parameters);
  await fs.access(path.join(root, 'Dados', 'parametros.json'));
  parameters.categories.expense[0].letter = 'e';
  await assert.rejects(saveParameters(root, parameters), /Classificações inválidas/);
});
test('gera formulários, pagina movimentos e preserva arquivos exportados', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-pdf-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const data = blank();
  data.entries = Array.from({ length: 53 }, (_, i) => entry({ id: String(i), document: String(i + 1) }));
  const s26 = await PDFDocument.load(await sheet(data, '2026-12', templates, false));
  assert.equal(s26.getPageCount(), 3);
  assert.equal(s26.getForm().getFields().length, 1011);
  assert.equal(s26.getForm().getTextField('902_1_S26Value_pagina2').getText(), '');
  assert.equal(s26.getForm().getTextField('902_54_S26Value_pagina2').getText(), '1234.56');
  assert.equal(s26.getForm().getTextField('904_35_S26TotalAmount').getText(), '65431.68');
  assert.equal((await PDFDocument.load(await monthlyReport(data, '2026-12', templates))).getPageCount(), 1);
  assert.equal((await PDFDocument.load(await receiptPdf({ date: '2026-12-11', description: 'Material', amount: 100, type: 'expense' }, templates))).getPageCount(), 1);
  const pdfAttachment = Buffer.from(await s26.save()).toString('base64');
  assert.equal((await PDFDocument.load(await attachmentPdf({ name: 'arquivo.pdf', data: pdfAttachment }))).getPageCount(), 3);
  const first = await exportMonth(data, '2026-12', templates, dir, false);
  const second = await exportMonth(data, '2026-12', templates, dir, false);
  assert.notEqual(first[0], second[0]);
  assert.equal((await fs.readdir(dir)).length, 4);
  const replaced = await exportMonth(data, '2026-12', templates, dir, false, true);
  assert.equal(first[0], replaced[0]);
  assert.equal((await fs.readdir(dir)).length, 4);
});
test('preenche e ordena linhas do S-26 e campos do S-24', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = blank();
  data.entries = [
    entry({ document: 'PIX-20', description: 'Segundo', categoryLetter: 'M', receipts: [
      { company: 'Fornecedor', document: 'NF-2', date: '2026-12-10', description: 'Pecas', amount: 123456 }
    ] }),
    entry({ id: '2', document: 'PIX-3', description: 'Primeiro' })
  ];
  const readPage = async (bytes, page = 1) => {
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
    return (await (await pdf.getPage(page)).getTextContent()).items;
  };
  const document = await PDFDocument.load(await sheet(data, '2026-12', templates, true));
  const form = document.getForm();
  assert.equal(form.getFields().length, 533);
  assert.equal(form.getTextField('900_59_Text').getText(), 'Primeiro');
  assert.equal(form.getTextField('900_60_Text').getText(), 'Segundo');
  assert.match(form.getTextField('900_61_Text').getText(), /Fornecedor - 10\/12\/2026 - NF-2/);
  assert.equal(form.getTextField('900_112_Text_C').getText(), 'M');
  assert.equal(form.getTextField('900_7_Text_C').getText(), '11');
  const amount = form.getTextField('902_54_S26Value');
  assert.equal(amount.getText(), '1234.56');
  const appearance = document.context.lookup(amount.acroField.getWidgets()[0].getNormalAppearance());
  const content = Buffer.from(decodePDFRawStream(appearance).decode()).toString('ascii');
  assert.match(content, /<312E3233342C3536>/);
  assert.ok(amount.acroField.dict.lookup(PDFName.of('AA')).has(PDFName.of('F')));
  const receipt = await readPage(await receiptPdf({ date: '2026-12-11', description: 'Material', amount: 123456, type: 'expense' }, templates));
  assert.ok(receipt.some(item => item.str === 'X' && Math.round(item.transform[4]) === 165));
  assert.ok(receipt.some(item => item.str === '11/12/2026' && Math.round(item.transform[4]) === 303));
  assert.ok(receipt.some(item => item.str === '1.234,56'));
});
test('preenche S-44 por classificação, preservando cálculo e exibição brasileira', async () => {
  const data = blank();
  data.opening = { donations: 10000, bank: 200000, other: 30000 };
  data.reserveOpening = 100000;
  data.entries = [
    entry({ type: 'income', amount: 123456, category: 'Donativos' }),
    entry({ id: '2', amount: 12345 }),
    entry({ id: '3', type: 'transfer', account: 'bank', destination: 'other', amount: 1000, category: '' })
  ];
  const pdf = await PDFDocument.load(await monthlyReport(data, '2026-12', templates));
  const form = pdf.getForm();
  assert.equal(form.getFields().length, 55);
  assert.equal(form.getTextField('900_4_Text').getText(), 'Donativos');
  assert.equal(form.getTextField('901_5_S44Rec').getText(), '1234.56');
  assert.equal(form.getTextField('901_49_S44EOM').getText(), '3511.11');
  assert.equal(form.getTextField('901_55_S44TotalFunds').getText(), '2511.11');
  const field = form.getTextField('901_5_S44Rec');
  const appearance = pdf.context.lookup(field.acroField.getWidgets()[0].getNormalAppearance());
  assert.match(Buffer.from(decodePDFRawStream(appearance).decode()).toString('ascii'), /<312E3233342C3536>/);
  assert.ok(form.getTextField('901_20_S44TotalRec').acroField.dict.lookup(PDFName.of('AA')).has(PDFName.of('C')));
});
test('fórmulas recalculam S-26 com múltiplas páginas', async () => {
  const data = blank();
  data.opening.bank = 100000;
  data.entries = Array.from({ length: 53 }, (_, i) => entry({ id: String(i), type: 'income', amount: 10000 }));
  const bytes = await sheet(data, '2026-12', templates, false);
  const document = await PDFDocument.load(bytes);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const parsed = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const annotations = [];
  for (let i = 1; i <= parsed.numPages; i++) annotations.push(...await (await parsed.getPage(i)).getAnnotations());
  const all = new Map(annotations.map(item => [item.fieldName, {
    name: item.fieldName,
    value: item.fieldValue === '' ? '' : Number.isFinite(Number(item.fieldValue)) ? Number(item.fieldValue) : item.fieldValue,
    script: item.actions?.Calculate?.[0]
  }]));
  all.get('902_1_S26Value_pagina2').value = 250;
  const co = document.catalog.AcroForm().lookup(PDFName.of('CO'));
  const context = { documentFileName: 'teste.pdf', getField: name => all.get(name) };
  for (const ref of co.asArray()) {
    const dict = document.context.lookup(ref);
    const name = dict.lookup(PDFName.of('T')).decodeText();
    const field = all.get(name);
    if (!field?.script) continue;
    const event = { target: field, value: field.value };
    vm.runInNewContext(`(function(){${field.script}\n}).call(context)`, { context, event, Math, Number });
    field.value = event.value;
  }
  assert.equal(all.get('902_53_S26TotalValue_pagina2').value, 250);
  assert.equal(all.get('904_34_S26TotalAmount').value, 5450);
  assert.equal(all.get('904_36_S26TotalAmount').value, 6450);
  assert.equal(all.get('904_42_S26TotalAmount').value, 6450);
});
