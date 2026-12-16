'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { blank, saveMonth } = require('../lib/storage');
const { summary, validateMonth } = require('../lib/accounting');
const { reserveStatement } = require('../lib/reserve-statement');

test('reservas futuras acumulam acréscimos e baixas por identificação', () => {
  const data = blank();
  data.reserveOpenings = { reforma: 10000, terreno: 5000 };
  data.reserveMovements = [
    { id: '1', type: 'increase', date: '2026-12-01', reserveId: 'reforma', description: 'Acréscimo', amount: 2000 },
    { id: '2', type: 'decrease', date: '2026-12-02', reserveId: 'terreno', description: 'Uso', amount: 1000 }
  ];
  data.entries = [
    { id: 'e', type: 'expense', date: '2026-12-03', amount: 3000, account: 'bank', document: '1', category: 'Despesa', description: 'Obra', reserveUsed: 3000, reserveId: 'reforma', receipts: [] }
  ];
  validateMonth('2026-12', data);
  const result = summary(data);
  assert.equal(result.reserveBalances.reforma, 9000);
  assert.equal(result.reserveBalances.terreno, 4000);
  assert.equal(result.reserve, 13000);
});

test('extrato reserva considera saldo inicial, entradas e saídas no período', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-reserve-statement-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const january = blank();
  january.reserveOpenings = { reforma: 10000 };
  january.reserveMovements = [
    { id: 'm1', type: 'increase', date: '2026-01-15', reserveId: 'reforma', description: 'Aporte', amount: 5000 }
  ];
  january.entries = [];
  await saveMonth(root, '2026-01', january);

  const march = blank();
  march.reserveMovements = [];
  march.reserveOpenings = { reforma: 15000 };
  march.entries = [
    { id: 'e1', type: 'expense', date: '2026-03-10', amount: 3000, account: 'bank', document: 'NF1', category: 'Obra', description: 'Pagamento', reserveUsed: 3000, reserveId: 'reforma', receipts: [] }
  ];
  await saveMonth(root, '2026-03', march);

  const report = await reserveStatement(root, 'reforma', 'Reforma do salão', '2026-01-01', '2026-12-31');
  assert.equal(report.initial, 10000);
  assert.equal(report.entries, 5000);
  assert.equal(report.exits, 3000);
  assert.equal(report.final, 12000);
  assert.deepEqual(report.rows.map(row => row.type), ['increase', 'decrease']);
});

test('formulário mostra campos da reserva somente ao marcar o uso e preenche o valor integral', () => {
  assert.match(require('node:fs').readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8'),
    /id="reserve-used-fields" hidden/);
  const appSource = require('node:fs').readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(appSource, /reserveUsedEdited = !!e\.reserveUsed/);
  assert.match(appSource, /const amount = parseMoney\(f\.amount\.value, 'lançamento'\)/);
  assert.match(appSource, /f\.reserveUsed\.value = inputMoney\(amount\)/);
});

test('interface inclui visualização resumida e detalhes individuais da reserva', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /data-action="view"/);
  assert.match(html, /id="entry-view-dialog"/);
  assert.match(html, /id="reserve-detail-dialog"/);
  assert.match(app, /function showEntryView\(entry\)/);
  assert.match(app, /function showReserveDetail\(reserveId\)/);
  assert.match(app, /Saldo inicial do mês/);
  assert.match(app, /Nenhuma despesa futura cadastrada/);
  assert.ok(html.indexOf('<h3>Classificações de documentos</h3') < html.indexOf('<h3 id="parameters-reserves-title">Reservas futuras</h3'));
});
