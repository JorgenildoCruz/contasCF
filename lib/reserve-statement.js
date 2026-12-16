'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { loadMonth } = require('./storage');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));
}

async function reserveStatement(root, reserveId, reserveName, start, end) {
  if (!reserveId || !reserveName?.trim()) throw new Error('Selecione a reserva futura.');
  if (!validDate(start) || !validDate(end) || end < start) throw new Error('Informe um período válido para o extrato.');
  const rootData = path.join(root, 'Dados');
  const months = [];
  let years;
  try { years = await fs.readdir(rootData, { withFileTypes: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; years = []; }
  for (const year of years.filter(entry => entry.isDirectory() && /^\d{4}$/.test(entry.name)).sort()) {
    const yearDir = path.join(rootData, year.name);
    let dirs;
    try { dirs = await fs.readdir(yearDir, { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; dirs = []; }
    for (const dir of dirs.filter(entry => entry.isDirectory() && /^(0[1-9]|1[0-2])$/.test(entry.name)).sort()) {
      const month = `${year.name}-${dir.name}`;
      const loaded = await loadMonth(root, month);
      if (loaded.exists) months.push({ month, data: loaded.data });
    }
  }

  let initial = 0;
  const movements = [];
  for (const { month, data } of months) {
    const activities = [];
    if (data.reserveOpenings?.[reserveId]) activities.push({
      date: `${month}-01`, type: 'opening', description: 'Saldo inicial informado', amount: data.reserveOpenings[reserveId]
    });
    for (const movement of data.reserveMovements || []) {
      if (movement.reserveId === reserveId) activities.push({
        date: movement.date,
        type: movement.type,
        description: movement.description,
        amount: movement.amount
      });
    }
    for (const entry of data.entries || []) {
      if (entry.reserveId === reserveId && entry.reserveUsed) activities.push({
        date: entry.date, type: 'decrease', description: entry.description, amount: entry.reserveUsed, document: entry.document
      });
    }
    for (const activity of activities.sort((a, b) => a.date.localeCompare(b.date))) {
      if (activity.date < start) {
        initial += activity.type === 'decrease' ? -activity.amount : activity.amount;
      } else if (activity.type === 'opening' && activity.date === start) {
        initial += activity.amount;
      } else if (activity.type !== 'opening' && activity.date >= start && activity.date <= end) {
        movements.push(activity);
      }
    }
  }
  let balance = initial;
  const rows = movements.map(activity => {
    balance += activity.type === 'decrease' ? -activity.amount : activity.amount;
    return { ...activity, balance };
  });
  const final = balance;
  const entries = rows.reduce((sum, row) => sum + (row.type === 'increase' || row.type === 'opening' ? row.amount : 0), 0);
  const exits = rows.reduce((sum, row) => sum + (row.type === 'decrease' ? row.amount : 0), 0);
  return { reserveId, reserveName, start, end, initial, entries, exits, final, rows };
}

async function reserveStatementPdf(report, identity = {}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]);
  let y = 790;
  const draw = (text, size = 10, useBold = false) => {
    if (y < 50) { page = pdf.addPage([595, 842]); y = 790; }
    page.drawText(String(text).slice(0, 120), { x: 45, y, size, font: useBold ? bold : font, color: rgb(0, 0, 0) });
    y -= size + 8;
  };
  const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  draw(identity.congregation || 'Comissão de funcionamento', 11, true);
  draw(`Extrato da reserva futura: ${report.reserveName}`, 14, true);
  draw(`Período: ${report.start.split('-').reverse().join('/')} a ${report.end.split('-').reverse().join('/')}`);
  y -= 4;
  draw(`Saldo inicial: ${money(report.initial)}`, 11, true);
  draw(`Entradas: ${money(report.entries)}  |  Saídas: ${money(report.exits)}  |  Saldo final: ${money(report.final)}`, 11, true);
  y -= 8;
  draw('Movimentações', 12, true);
  if (!report.rows.length) draw('Nenhuma movimentação no período.');
  for (const row of report.rows) {
    const type = row.type === 'opening' ? 'Saldo inicial' : row.type === 'increase' ? 'Entrada' : 'Saída';
    draw(`${row.date.split('-').reverse().join('/')} | ${type} | ${row.description}${row.document ? ` | Doc. ${row.document}` : ''}`);
    draw(`${row.type === 'decrease' ? '-' : '+'} ${money(row.amount)} | Saldo: ${money(row.balance)}`, 9);
  }
  return pdf.save();
}

module.exports = { reserveStatement, reserveStatementPdf };
