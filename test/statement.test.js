const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, StandardFonts } = require('@cantoo/pdf-lib');
const { PDFDocument: RegularPDFDocument } = require('pdf-lib');
const { parseStatementPages, readStatement, unlockPdf, inspectPdf } = require('../lib/statement');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const item = (text, x, y) => ({ str: text, transform: [1, 0, 0, 1, x, y] });
const header = () => [
  item('Data', 36, 621), item('Histórico', 106, 621), item('Docto.', 294, 621),
  item('Crédito (R$)', 364, 621), item('Débito (R$)', 434, 621), item('Saldo (R$)', 504, 621)
];

test('interpretação de extrato compartilhada funciona sem APIs do Node', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'statement-parser.js'), 'utf8'), context);
  const pages = [[...header(), item('01/10/2026', 36, 590), item('Doação', 106, 590),
    item('001', 294, 590), item('R$ 10,00', 364, 590)]];
  assert.deepEqual(JSON.parse(JSON.stringify(context.statementParser.parseStatementPages(pages, '2026-10'))),
    [{ date: '2026-10-01', description: 'Doação', document: '001', amount: 1000, type: 'income' }]);
});

test('extrai movimentações, ignora saldos e totais e mantém data entre páginas', () => {
  const pages = [[...header(),
    item('30/09/2026', 36, 606), item('Saldo Anterior', 106, 606),
    item('01/10/2026', 36, 590), item('Doação', 106, 590), item('001', 294, 590), item('R$ 10,00', 364, 590),
    item('Pagamento', 106, 568), item('mensal', 106, 553), item('002', 294, 561), item('R$ -2,50', 434, 561),
    item('Saldo do Dia', 106, 537)
  ], [
    item('Outro pagamento', 106, 718), item('003', 294, 718), item('R$ -1,00', 434, 718),
    item('Total', 106, 680), item('R$ 10,00', 364, 680), item('R$ -3,50', 434, 680),
    item('texto fora da tabela', 106, 650)
  ]];
  assert.deepEqual(parseStatementPages(pages, '2026-10'), [
    { date: '2026-10-01', description: 'Doação', document: '001', amount: 1000, type: 'income' },
    { date: '2026-10-01', description: 'Pagamento mensal', document: '002', amount: 250, type: 'expense' },
    { date: '2026-10-01', description: 'Outro pagamento', document: '003', amount: 100, type: 'expense' }
  ]);
});

test('rejeita datas ambíguas em vez de escolher uma silenciosamente', () => {
  const page = [...header(), item('01/10/2026', 36, 610), item('02/10/2026', 36, 600),
    item('Pagamento', 106, 600), item('001', 294, 600), item('R$ -2,50', 434, 600)];
  assert.throws(() => parseStatementPages([page], '2026-10'), /Datas ambíguas/);
});

test('PDF protegido é lido com senha e salvo sem senha', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([600, 800]);
  for (const cell of [...header(), item('01/10/2026', 36, 590), item('Doação', 106, 590),
    item('001', 294, 590), item('R$ 10,00', 364, 590)])
    page.drawText(cell.str, { x: cell.transform[4], y: cell.transform[5], size: 8, font });
  pdf.encrypt({ userPassword: 'senha-teste', ownerPassword: 'outra-senha' });
  const attachment = { name: 'teste.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  await assert.rejects(readStatement(attachment, 'errada', '2026-10'), /senha correta/);
  const result = await readStatement(attachment, 'senha-teste', '2026-10');
  assert.equal(result.entries.length, 1);
  const unlocked = await RegularPDFDocument.load(Buffer.from(result.attachment.data, 'base64'));
  assert.equal(unlocked.getPageCount(), 1);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(Buffer.from(result.attachment.data, 'base64')), useSystemFonts: true });
  const readable = await task.promise;
  assert.ok((await (await readable.getPage(1)).getTextContent()).items.some(i => i.str === 'Doação'));
  await task.destroy();
});

test('desbloqueia documento PDF genérico sem exigir formato de extrato', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText('Documento mensal');
  pdf.addPage();
  pdf.encrypt({ userPassword: 'senha', ownerPassword: 'outra' });
  const attachment = { name: 'documento.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  assert.deepEqual(await inspectPdf(attachment), { needsPassword: true });
  await assert.rejects(unlockPdf(attachment, 'incorreta'), /senha correta/);
  await assert.rejects(unlockPdf({ ...attachment, name: 'imagem.png' }, 'senha'), /arquivo PDF/);
  const result = await unlockPdf(attachment, 'senha');
  assert.equal(result.name, attachment.name);
  const output = await RegularPDFDocument.load(Buffer.from(result.data, 'base64'));
  assert.equal(output.getPageCount(), 2);
  assert.deepEqual(await inspectPdf(result), { needsPassword: false });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(Buffer.from(result.data, 'base64')) });
  const readable = await task.promise;
  assert.ok((await (await readable.getPage(1)).getTextContent()).items.some(i => i.str === 'Documento mensal'));
  await task.destroy();
});

test('PDF com senha de proprietário e abertura livre é salvo sem criptografia', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.encrypt({ userPassword:'', ownerPassword:'proprietario' });
  const attachment = { name:'conta.pdf', data:Buffer.from(await pdf.save()).toString('base64') };
  const inspected = await inspectPdf(attachment);
  assert.equal(inspected.needsPassword, false);
  assert.ok(inspected.attachment);
  assert.equal((await RegularPDFDocument.load(Buffer.from(inspected.attachment.data, 'base64'))).getPageCount(), 1);
});

test('PDF inválido informa erro de leitura após liberar recursos', async () => {
  const attachment = { name: 'invalido.pdf', data: Buffer.from('não é um PDF').toString('base64') };
  await assert.rejects(inspectPdf(attachment), /Não foi possível ler o PDF/);
  await assert.rejects(unlockPdf(attachment, ''), /Não foi possível ler o PDF/);
  await assert.rejects(readStatement(attachment, '', '2026-10'), /Não foi possível ler o PDF/);
});

test('recusa valor não reconhecido em vez de omitir uma movimentação', () => {
  const page = [...header(), item('01/10/2026', 36, 590), item('Doação', 106, 590),
    item('001', 294, 590), item('10,00', 364, 590)];
  assert.throws(() => parseStatementPages([page], '2026-10'), /não reconhecido/);
});

test('rendimento após saldo anterior de outro mês é atribuído à data do movimento', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([600, 800]);
  const cells = [...header(),
    item('01/09/2026', 36, 606), item('Saldo Anterior', 106, 606),
    item('R$ 100,00', 504, 606),
    item('01/10/2026', 36, 582), item('RENDIMENTOS', 106, 590),
    item('APLICACAO', 106, 575), item('123456', 294, 582),
    item('R$ 0,92', 364, 582), item('R$ 100,92', 504, 582),
    item('Saldo do Dia', 106, 560), item('R$ 100,92', 504, 560),
    item('Total', 106, 530), item('R$ 0,92', 364, 530), item('R$ 0,00', 434, 530)
  ];
  for (const cell of cells)
    page.drawText(cell.str, { x: cell.transform[4], y: cell.transform[5], size: 8, font });
  pdf.encrypt({ userPassword: 'senha', ownerPassword: 'proprietario' });
  const attachment = { name: 'extrato.pdf', data: Buffer.from(await pdf.save()).toString('base64') };
  const result = await readStatement(attachment, 'senha', '2026-10');
  assert.deepEqual(result.entries, [{
    date: '2026-10-01', description: 'RENDIMENTOS APLICACAO', document: '123456', amount: 92, type: 'income'
  }]);
  await assert.rejects(readStatement(attachment, 'senha', '2026-09'), /Nenhuma movimentação encontrada para 09\/2026.*movimentações em: 10\/2026/);
});
