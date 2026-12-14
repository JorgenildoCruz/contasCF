const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { blank, blankParameters, saveMonth, saveParameters } = require('../lib/storage');
const { annualAnalysis } = require('../lib/annual');
const { annualWorkbook } = require('../lib/annual-xlsx');

const congregation = (id, name, publishers) => ({ id, name, number: '', accountHolder: '', publishers, maintenance: null, midweek: { day: '', time: '' }, weekend: { day: '', time: '' } });
const entry = (date, type, categoryId, category, amount, extra = {}) => ({ id: `${date}-${categoryId}-${amount}`, date, type, categoryId, category, categoryLetter: 'A', amount, account: 'bank', destination: '', document: '1', description: 'Histórico', reserveUsed: 0, receipts: [], ...extra });

test('análise agrega referências entre anos, legado, categorias e médias sem perda de precisão', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-annual-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const p = blankParameters();
  p.categories.income = [{ id: 'm', description: 'Manutenção', letter: 'M', maintenanceFee: true }, { id: 'i', description: 'Doação', letter: 'D' }];
  p.categories.expense = [{ id: 'b', description: 'Água', letter: 'A' }, { id: 'a', description: 'Energia', letter: 'E' }];
  p.congregations = [congregation('z', 'Zulu', 30), congregation('a', 'Alfa', 20)];
  await saveParameters(root, p);
  const dec = blank();
  dec.entries = [entry('2025-12-20', 'income', 'm', 'Manutenção', 5000, { congregationId: 'a', referenceMonth: '2026-01', maintenanceFee: true })];
  await saveMonth(root, '2025-12', dec);
  const jan = blank();
  jan.entries = [
    entry('2026-01-03', 'income', 'm', 'Manutenção', 4000, { congregationId: 'z' }),
    entry('2026-01-04', 'income', 'm', 'Manutenção', 1000),
    entry('2026-01-05', 'income', 'i', 'Doação', 2000),
    entry('2026-01-06', 'expense', 'a', 'Energia', 10001),
    entry('2026-01-07', 'expense', 'b', 'Água', 4000),
    entry('2026-01-08', 'income', 'm', 'Manutenção', 3000, { congregationId: 'removed', congregationName: 'Antiga', referenceMonth: '2026-02', maintenanceFee: true })
  ];
  await saveMonth(root, '2026-01', jan);
  const march = blank();
  march.entries = [entry('2026-03-01', 'expense', 'a', 'Energia', 10000)];
  await saveMonth(root, '2026-03', march);
  const next = blank();
  next.entries = [entry('2027-01-02', 'income', 'm', 'Manutenção', 6000, { congregationId: 'a', referenceMonth: '2026-12', maintenanceFee: true })];
  await saveMonth(root, '2027-01', next);

  const r = await annualAnalysis(root, 2026, 10);
  assert.deepEqual(r.maintenanceRows.map(row => row.name), ['Alfa', 'Antiga (cadastro removido)', 'Sem congregação informada', 'Zulu']);
  assert.equal(r.maintenanceRows[0].months[0], 5000);
  assert.equal(r.maintenanceRows[0].months[11], 6000);
  assert.equal(r.maintenanceRows[1].months[1], 3000);
  assert.equal(r.maintenanceRows[2].months[0], 1000);
  assert.equal(r.maintenanceRows[3].months[0], 4000);
  assert.equal(r.incomeRows[0].months[0], 2000);
  assert.deepEqual(r.expenseRows.map(row => row.name), ['Água', 'Energia']);
  assert.equal(r.expenseMonthCount, 2);
  assert.equal(r.total, 24001);
  assert.equal(r.average, 12000.5);
  assert.equal(r.perPublisher, 12000.5 * 1.1 / 50);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await annualWorkbook(r, 'expense'));
  const sheet = workbook.getWorksheet('Despesas');
  assert.equal(sheet.getCell('B3').value, 40);
  assert.equal(sheet.getCell('C3').value, 0);
  assert.equal(sheet.getCell('C3').numFmt, '#,##0.00;-#,##0.00;"-"');
  assert.equal(sheet.getCell('O4').value, 100.005);
  assert.equal(sheet.getCell('N3').font.bold, true);
  assert.equal(sheet.getCell('O3').font.bold, true);
  assert.notEqual(sheet.getCell('B3').font?.bold, true);
  for (const column of ['A', 'B', 'N', 'O']) assert.equal(sheet.getCell(`${column}5`).font.bold, true);
  const income = new ExcelJS.Workbook();
  await income.xlsx.load(await annualWorkbook(r, 'income'));
  assert.equal(income.getWorksheet('Receitas').getCell('B3').value, 50);
  assert.equal(income.getWorksheet('Receitas').getCell('C3').value, 0);
  assert.equal(income.getWorksheet('Receitas').getCell('C3').numFmt, '#,##0.00;-#,##0.00;"-"');
  assert.equal(income.getWorksheet('Receitas').getCell('B7').value, 100);
  for (const address of ['N3', 'A7', 'B7', 'N7', 'N11', 'A12', 'B12', 'N12']) {
    assert.equal(income.getWorksheet('Receitas').getCell(address).font.bold, true, address);
  }
});

test('publicadores ausentes impedem cálculo até informar total; mês inválido é rejeitado', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-annual-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const p = blankParameters();
  p.congregations = [congregation('a', 'Alfa', null)];
  p.categories.expense = [{ id: 'a', description: 'Água', letter: 'A' }];
  await saveParameters(root, p);
  const data = blank();
  data.entries = [entry('2026-02-01', 'expense', 'a', 'Água', 10000)];
  await saveMonth(root, '2026-02', data);
  assert.equal((await annualAnalysis(root, 2026)).perPublisher, null);
  assert.equal((await annualAnalysis(root, 2026, 10, 10)).perPublisher, 1100);
  assert.equal((await annualAnalysis(root, 2026, 0, 0)).perPublisher, null);
  await assert.rejects(annualAnalysis(root, 2026, 0, -1), /publicadores/);
  data.entries[0].referenceMonth = '2026-13';
  await assert.rejects(saveMonth(root, '2026-02', data), /Referência/);
});
