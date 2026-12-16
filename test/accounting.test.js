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
test('diferenças de comprovantes admitem acréscimos e reduções válidos sem alterar o lançamento', () => {
  const data = blank();
  const receipt = { company: 'Fornecedor', document: 'NF', date: '2026-12-01', description: 'Material', amount: 10000 };
  data.entries = [entry({ amount: 12000, receipts: [receipt] })];
  validateMonth('2026-12', data);
  for (const amount of [2000, -2000, -10000]) {
    receipt.difference = { description: 'Frete', amount };
    validateMonth('2026-12', data);
    assert.equal(summary(data).outgoing.bank, 12000);
  }
  for (const difference of [
    { description: '', amount: 1 }, { description: 'Taxa', amount: 0 },
    { description: 'Taxa', amount: -10001 }, { description: 'Taxa', amount: 1.5 },
    { description: 'Taxa', amount: Number.MAX_SAFE_INTEGER }, 'inválido'
  ]) {
    receipt.difference = difference;
    assert.throws(() => validateMonth('2026-12', data), /diferença/);
  }
  delete receipt.difference;
  receipt.amount = Number.MAX_SAFE_INTEGER;
  data.entries[0].receipts.push({ ...receipt, amount: 1 });
  assert.throws(() => validateMonth('2026-12', data), /soma dos comprovantes/);
});
test('S-26 detalhado informa diferença sem duplicar o valor contábil', async () => {
  const data = blank();
  data.entries = [entry({ amount: 9000, receipts: [{
    company: 'Fornecedor', document: 'NF', date: '2026-12-01', description: 'Material', amount: 10000,
    difference: { description: 'Desconto', amount: -1000 }
  }] })];
  const document = await PDFDocument.load(await sheet(data, '2026-12', templates, true));
  const form = document.getForm();
  assert.match(form.getTextField('900_61_Text').getText(), /Diferença \(redução\): Desconto/);
  assert.equal(form.getTextField('902_54_S26Value').getText(), '90.00');
});
test('exportação inclui separadamente o anexo da diferença', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-diferenca-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pdf = await PDFDocument.create(); pdf.addPage();
  const attachment = { name: 'documento.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  const data = blank();
  data.entries = [entry({ amount: 11000, receipts: [{
    company: 'Empresa', document: 'NF', date: '2026-12-01', description: 'Material', amount: 10000,
    attachment, difference: { description: 'Frete', amount: 1000, attachment }
  }] })];
  const files = await exportMonth(data, '2026-12', templates, dir, true);
  assert.equal(files.length, 4);
  assert.ok(files.some(file => file.endsWith('-diferenca.pdf')));
  const attachments = files.slice(2).map(file => path.basename(file));
  assert.deepEqual([...attachments].sort(), attachments);
  assert.match(attachments[0], /-comprovante\.pdf$/);
});
test('exporta documentos mensais após relatórios e antes de comprovantes conforme prioridade atual', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-documentos-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pdf = await PDFDocument.create(); pdf.addPage();
  const attachment = { name: 'arquivo.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  const data = blank();
  data.documents = [
    { id: 'a', categoryId: 'a', category: 'Primeiro antigo', priority: 1, description: 'Documento A', attachment },
    { id: 'b', categoryId: 'b', category: 'Segundo', priority: 2, description: 'Documento B', attachment }
  ];
  data.entries = [entry({ attachment })];
  validateMonth('2026-12', data);
  const files = await exportMonth(data, '2026-12', templates, dir, false, false, [{ id: 'a', description: 'Primeiro atualizado', priority: 3 }]);
  const names = files.map(file => path.basename(file));
  assert.match(names[0], /^01-S-26/);
  assert.match(names[1], /^02-S-44/);
  assert.match(names[2], /^03-01-Segundo/);
  assert.match(names[3], /^03-02-Primeiro-atualizado/);
  assert.match(names[4], /^04-/);
  assert.match(names[4], /-00-Material\.pdf$/);
  assert.deepEqual([...names].sort(), names);
  assert.deepEqual(Buffer.from(await fs.readFile(files[2])), Buffer.from(attachment.data, 'base64'));
});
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
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    try {
      const pdf = await task.promise;
      return (await (await pdf.getPage(page)).getTextContent()).items;
    } finally { await task.destroy(); }
  };
  const document = await PDFDocument.load(await sheet(data, '2026-12', templates, true));
  const form = document.getForm();
  assert.equal(form.getFields().length, 533);
  assert.equal(form.getTextField('900_59_Text').getText(), 'Primeiro');
  assert.equal(form.getTextField('900_60_Text').getText(), 'Segundo');
  assert.match(form.getTextField('900_61_Text').getText(), /^ {5}Fornecedor - NF-2\s+R\$ 1\.234,56$/);
  assert.equal(form.getTextField('900_112_Text_C').getText(), 'M');
  assert.equal(form.getTextField('900_7_Text_C').getText(), '11');
  const amount = form.getTextField('902_54_S26Value');
  assert.equal(amount.getText(), '1234.56');
  const appearance = document.context.lookup(amount.acroField.getWidgets()[0].getNormalAppearance());
  const content = Buffer.from(decodePDFRawStream(appearance).decode()).toString('ascii');
  assert.match(content, /<312E3233342C3536>/);
  assert.ok(amount.acroField.dict.lookup(PDFName.of('AA')).has(PDFName.of('F')));
  const receipt = await readPage(await receiptPdf({ date: '2026-12-11', description: 'Material', amount: 123456, type: 'expense' }, templates));
  assert.ok(receipt.some(item => item.str === 'X' && Math.abs(item.transform[4] - 166.7) < 0.1));
  assert.ok(receipt.some(item => item.str === '11/12/2026' && item.transform[4] > 315 && Math.abs(item.transform[5] - 190.5) < 0.1));
  assert.ok(receipt.some(item => item.str === '1.234,56'));
});
test('S-26 usa fonte fixa e uma linha por comprovante na ordem dos arquivos exportados', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-s26-linhas-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pdf = await PDFDocument.create(); pdf.addPage();
  const attachment = { name: 'nota.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  const data = blank();
  data.congregation = 'Comissão Central'; data.city = 'Salvador'; data.state = 'BA';
  data.entries = [entry({ amount: 15000, categoryLetter: 'M', receipts: [
    { company: 'Fornecedor muito longo para verificar o ajuste do texto', document: 'NF-10', date: '2026-12-02', description: 'Descrição muito longa que deve ser abreviada sem perder o valor', amount: 10000, attachment },
    { company: 'Empresa', document: 'NF-2', date: '2026-12-01', description: 'Material', amount: 5000, attachment }
  ] })];
  const files = await exportMonth(data, '2026-12', templates, dir, true);
  assert.match(path.basename(files[2]), /-01-NF-2-Empresa/);
  assert.match(path.basename(files[3]), /-02-NF-10-Fornecedor/);
  const doc = await PDFDocument.load(await fs.readFile(files[0]));
  const form = doc.getForm(), first = form.getTextField('900_60_Text'), second = form.getTextField('900_61_Text');
  assert.match(first.getText(), /^ {5}Empresa - NF-2 .*R\$ 50,00$/);
  assert.match(second.getText(), /^ {5}Fornecedor .*\.\.\. - NF-10\s+R\$ 100,00$/);
  assert.doesNotMatch(first.getText(), /Material|01\/12\/2026|\.\.\./);
  assert.equal(form.getTextField('900_62_Text').getText() || '', '');
  const appearance = field => Buffer.from(decodePDFRawStream(doc.context.lookup(field.acroField.getWidgets()[0].getNormalAppearance())).decode()).toString('ascii');
  assert.match(appearance(first), / 8 Tf/);
  assert.match(appearance(form.getTextField('900_1_Text_C')), / 10 Tf/);
  for (const name of ['900_7_Text_C', '900_111_Text_C', '902_54_S26Value', '900_59_Text'])
    assert.match(appearance(form.getTextField(name)), name.includes('Text_C') ? / 10 Tf/ : / 8 Tf/);
  const font = await doc.embedFont(require('pdf-lib').StandardFonts.Helvetica);
  for (const field of [first, second]) {
    const text = field.getText();
    assert.ok(font.widthOfTextAtSize(text, 8) <= 184);
    const end = font.widthOfTextAtSize(text, 8);
    assert.ok(end > 181, `valor não está ao final: ${end}`);
  }
});
test('paginação do S-26 preserva uma linha por comprovante e fontes na segunda página', async () => {
  const data = blank();
  data.entries = [entry({ receipts: Array.from({ length: 53 }, (_, i) => ({
    company: 'Fornecedor', document: String(i + 1), date: '2026-12-01',
    description: 'Material', amount: 100
  })) })];
  const document = await PDFDocument.load(await sheet(data, '2026-12', templates, true));
  assert.equal(document.getPageCount(), 3);
  const form = document.getForm();
  assert.match(form.getTextField('900_110_Text').getText(), /^ {5}Fornecedor - 51\s+R\$/);
  const next = form.getTextField('900_59_Text_pagina2');
  assert.match(next.getText(), /^ {5}Fornecedor - 52\s+R\$/);
  assert.match(form.getTextField('900_60_Text_pagina2').getText(), /^ {5}Fornecedor - 53\s+R\$/);
  const appearance = Buffer.from(decodePDFRawStream(document.context.lookup(next.acroField.getWidgets()[0].getNormalAppearance())).decode()).toString('ascii');
  assert.match(appearance, / 8 Tf/);
  for (const name of ['901_1_S26Value', '901_1_S26Value_pagina2', '902_54_S26Value_pagina2', '903_106_S26TotalValue_pagina2']) {
    const field = form.getTextField(name);
    const normal = Buffer.from(decodePDFRawStream(document.context.lookup(field.acroField.getWidgets()[0].getNormalAppearance())).decode()).toString('ascii');
    assert.match(normal, / 8 Tf/, `${name} deve usar fonte 8`);
  }
});
test('S-26 rejeita documento que não cabe sem truncar seu número', async () => {
  const data = blank();
  data.entries = [entry({ receipts: [{ company: 'Fornecedor', document: '9'.repeat(100), date: '2026-12-01', description: 'Material', amount: 100 }] })];
  await assert.rejects(sheet(data, '2026-12', templates, true), /número do documento/i);
});
test('S-44 mostra reservas futuras por nome e soma seus saldos sem repetir valores', async () => {
  const data = blank();
  data.reserveOpenings = { reforma: 10000, compra: 5000 };
  data.reserveMovements = [
    { id: 'm1', type: 'increase', reserveId: 'reforma', date: '2026-12-02', description: 'Aporte', amount: 2000 },
    { id: 'm2', type: 'decrease', reserveId: 'compra', date: '2026-12-03', description: 'Uso', amount: 1000 }
  ];
  const futureReserves = [
    { id: 'reforma', name: 'Reforma do salão', active: true, startDate: '', endDate: '' },
    { id: 'compra', name: 'Compra de cadeiras', active: true, startDate: '', endDate: '' }
  ];
  const pdf = await PDFDocument.load(await monthlyReport(data, '2026-12', templates, [], futureReserves));
  const form = pdf.getForm();
  assert.equal(form.getTextField('900_50_Text').getText(), 'Reforma do salão\nCompra de cadeiras');
  assert.doesNotMatch(form.getTextField('900_50_Text').getText(), /R\$/);
  assert.equal(form.getTextField('901_51_S44Spec').getText(), '160.00');
  assert.equal(form.getTextField('901_54_S44TotalSpec').getText(), '160.00');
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
  for (const f of form.getFields()) assert.match(f.acroField.getDefaultAppearance(), /8 Tf/);
  const appearance = pdf.context.lookup(field.acroField.getWidgets()[0].getNormalAppearance());
  assert.match(Buffer.from(decodePDFRawStream(appearance).decode()).toString('ascii'), /<312E3233342C3536>/);
  assert.ok(form.getTextField('901_20_S44TotalRec').acroField.dict.lookup(PDFName.of('AA')).has(PDFName.of('C')));
});
test('S-44 prioriza despesas fixas, ordena por valor e consolida excesso sem perder valores', async () => {
  const data = blank();
  const categories = Array.from({ length: 15 }, (_, i) => ({ id:`c${i}`, description:`Despesa ${String(i).padStart(2, '0')}`, fixedExpense: i === 0 || i === 2 }));
  categories[14].description = 'Outras despesas';
  data.entries = categories.map((c, i) => entry({ id:`e${i}`, categoryId:c.id, category:c.description, amount:(i + 1) * 100 }));
  data.entries.push(entry({ id:'legacy', category:'Despesa 00', amount:100 }));
  const pdf = await PDFDocument.load(await monthlyReport(data, '2026-12', templates, categories));
  const form = pdf.getForm();
  assert.equal(form.getTextField('900_21_Text').getText(), 'Despesa 02');
  assert.equal(form.getTextField('900_23_Text').getText(), 'Despesa 00');
  assert.equal(form.getTextField('900_25_Text').getText(), 'Despesa 13');
  assert.equal(form.getTextField('900_45_Text').getText(), 'Outras despesas');
  const amounts = Array.from({ length:13 }, (_, i) => Number(form.getTextField(`901_${22 + 2 * i}_S44Ex`).getText()));
  assert.equal(amounts.reduce((a, b) => a + b, 0), 121);
  assert.equal(Number(form.getTextField('901_47_S44TotalEx').getText()), 121);
  assert.equal(form.getFields().length, 55);
});
test('S-44 preserva 13 classificações sem agrupamento', async () => {
  const data = blank();
  data.entries = Array.from({ length:13 }, (_, i) => entry({ id:String(i), category:`Categoria ${i}`, amount:(i + 1) * 100 }));
  const pdf = await PDFDocument.load(await monthlyReport(data, '2026-12', templates));
  const form = pdf.getForm();
  assert.equal(form.getTextField('900_21_Text').getText(), 'Categoria 12');
  assert.equal(form.getTextField('900_45_Text').getText(), 'Categoria 0');
});
test('exportação aplica prioridade das classificações de despesa ao S-44', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-s44-'));
  try {
    const data = blank();
    data.entries = [
      entry({ id:'1', categoryId:'f', category:'Fixa', amount:100 }),
      entry({ id:'2', categoryId:'v', category:'Variável', amount:10000 })
    ];
    const files = await exportMonth(data, '2026-12', templates, dir, false, false, [], [{ id:'f', description:'Fixa', fixedExpense:true }]);
    const pdf = await PDFDocument.load(await fs.readFile(files[1]));
    assert.equal(pdf.getForm().getTextField('900_21_Text').getText(), 'Fixa');
    assert.equal(pdf.getForm().getTextField('900_23_Text').getText(), 'Variável');
  } finally { await fs.rm(dir, { recursive:true, force:true }); }
});
test('campos calculados do S-44 recalculam em ordem após edição', async () => {
  const data = blank();
  data.opening.bank = 10000; data.reserveOpening = 3000;
  data.entries = [entry({ type:'income', category:'Receita', amount:5000 }), entry({ id:'2', category:'Despesa', amount:2000 })];
  const bytes = await monthlyReport(data, '2026-12', templates);
  const document = await PDFDocument.load(bytes);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts:true });
  const parsed = await task.promise;
  const annotations = await (await parsed.getPage(1)).getAnnotations();
  const all = new Map(annotations.map(item => [item.fieldName, {
    value: item.fieldValue === '' ? '' : Number.isFinite(Number(item.fieldValue)) ? Number(item.fieldValue) : item.fieldValue,
    script: item.actions?.get('Calculate')?.[0]
  }]));
  all.get('901_5_S44Rec').value = 75;
  all.get('901_22_S44Ex').value = 25;
  const context = { documentFileName:'outro-nome.pdf', getField:name => all.get(name) };
  const co = document.catalog.AcroForm().lookup(PDFName.of('CO'));
  for (const ref of co.asArray()) {
    const name = document.context.lookup(ref).lookup(PDFName.of('T')).decodeText();
    const field = all.get(name), event = { target:field, value:field.value };
    assert.ok(field?.script, `Fórmula ausente para ${name}`);
    vm.runInNewContext(`(function(){${field.script}\n}).call(context)`, { context, event, Math, Number });
    field.value = event.value;
  }
  assert.equal(all.get('901_20_S44TotalRec').value, 75);
  assert.equal(all.get('901_47_S44TotalEx').value, 25);
  assert.equal(all.get('901_48_S44SurDef').value, 50);
  assert.equal(all.get('901_49_S44EOM').value, 150);
  assert.equal(all.get('901_54_S44TotalSpec').value, 30);
  assert.equal(all.get('901_55_S44TotalFunds').value, 120);
  await task.destroy();
});
test('fórmulas recalculam S-26 com múltiplas páginas', async () => {
  const data = blank();
  data.opening.bank = 100000;
  data.entries = Array.from({ length: 53 }, (_, i) => entry({ id: String(i), type: 'income', amount: 10000 }));
  const bytes = await sheet(data, '2026-12', templates, false);
  const document = await PDFDocument.load(bytes);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const parsed = await task.promise;
  const annotations = [];
  for (let i = 1; i <= parsed.numPages; i++) annotations.push(...await (await parsed.getPage(i)).getAnnotations());
  const all = new Map(annotations.map(item => [item.fieldName, {
    name: item.fieldName,
    value: item.fieldValue === '' ? '' : Number.isFinite(Number(item.fieldValue)) ? Number(item.fieldValue) : item.fieldValue,
    script: item.actions?.get('Calculate')?.[0]
  }]));
  assert.ok(all.get('902_53_S26TotalValue_pagina2').script);
  assert.ok(all.get('904_34_S26TotalAmount').script);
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
  await task.destroy();
});
