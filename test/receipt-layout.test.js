const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { receiptPdf } = require('../lib/reports');

const templates = path.join(__dirname, '..', 'Modelo');
const item = (items, text) => items.find(entry => entry.str === text);

test('S-24 alinha marcação, data, descrição e valor nas linhas do modelo', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  for (const type of ['income', 'expense']) {
    const description = 'Taxa de Manutenção - Engenho Velho da Federação (E000000002026120)';
    const bytes = await receiptPdf({ date: '2026-12-06', description, amount: 91200, type }, templates);
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const items = (await page.getTextContent()).items;
    const date = item(items, '06/12/2026');
    assert.ok(date.transform[4] >= 303.4 && date.transform[4] + date.width <= 372.6);
    assert.ok(Math.abs((date.transform[4] + date.width / 2) - 338) < 0.2);
    assert.ok(date.transform[5] > 189);
    const mark = item(items, 'X');
    const x = type === 'income' ? 38.8 : 166.7;
    assert.ok(Math.abs(mark.transform[4] - x) < 0.1);
    assert.ok(mark.transform[5] >= 176.3 && mark.transform[5] <= 179);
    const descriptionItems = items.filter(i => i.str && i.transform[4] === 38 && i.transform[5] <= 116 && i.transform[5] >= 87);
    assert.ok(descriptionItems.length >= 2 && descriptionItems.length <= 3);
    assert.equal(descriptionItems.map(i => i.str).join(' '), description);
    for (const [index, line] of descriptionItems.entries()) {
      assert.ok(line.transform[4] + line.width <= 278.01);
      assert.ok(Math.abs(line.transform[5] - (115.5 - index * 14.2406)) < 0.01);
    }
    const amounts = items.filter(i => i.str === '912,00');
    assert.equal(amounts.length, 2);
    assert.ok(amounts.some(i => Math.abs(i.transform[5] - descriptionItems[0].transform[5]) < 0.01 && i.transform[4] >= 299 && i.transform[4] + i.width <= 358.51));
    assert.ok(amounts.some(i => Math.abs(i.transform[5] - 72.8) < 0.01));
    await task.destroy();
  }
});

test('S-24 quebra texto sem espaços e informa quando ultrapassa as três linhas', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const description = 'A'.repeat(90);
  const bytes = await receiptPdf({ date: '2026-12-06', description, amount: 100, type: 'income' }, templates);
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const doc = await task.promise;
  const lines = (await (await doc.getPage(1)).getTextContent()).items.filter(i => /^A+$/.test(i.str));
  assert.ok(lines.length > 1);
  assert.equal(lines.map(i => i.str).join(''), description);
  assert.ok(lines.every(i => i.transform[4] + i.width <= 278.01));
  await task.destroy();
  await assert.rejects(receiptPdf({ date: '2026-12-06', description: 'A'.repeat(500), amount: 100, type: 'income' }, templates), /longa demais/);
});
