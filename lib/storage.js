const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { validateMonth } = require('./accounting');

function monthDir(root, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês inválido.');
  return path.join(root, 'Dados', month.slice(0, 4), month.slice(5, 7));
}
function previousMonth(month) {
  monthDir('.', month);
  const [year, m] = month.split('-').map(Number);
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`;
}
function blank() {
  return { version: 1, congregation: '', city: '', state: '', address: '', opening: { donations: 0, bank: 0, other: 0 }, reserveOpening: 0, reserveIncrease: 0, reserveMovements: [], entries: [] };
}
function blankParameters() {
  return { congregation: '', city: '', state: '', address: '', categories: { income: [], expense: [] } };
}
async function loadParameters(root) {
  try { return { exists: true, data: JSON.parse(await fs.readFile(path.join(root, 'Dados', 'parametros.json'), 'utf8')) }; }
  catch (error) { if (error.code === 'ENOENT') return { exists: false, data: blankParameters() }; throw error; }
}
async function writeJson(dir, file, data) {
  await fs.mkdir(dir, { recursive: true });
  const temporary = path.join(dir, `.contascf-${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(data, null, 2), { flag: 'wx' });
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}
async function saveParameters(root, data) {
  if (!data || !data.categories || !['income', 'expense'].every(type => Array.isArray(data.categories[type]) &&
    data.categories[type].every(c => typeof c.id === 'string' && c.description?.trim() && /^[A-Z]$/.test(c.letter))))
    throw new Error('Classificações inválidas. Informe descrição e uma letra de A a Z.');
  const dir = path.join(root, 'Dados');
  await writeJson(dir, path.join(dir, 'parametros.json'), data);
}
async function loadMonth(root, month) {
  const file = path.join(monthDir(root, month), month.replace('-', '') + '.json');
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    validateMonth(month, data);
    return { exists: true, data };
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, data: blank() };
    throw error;
  }
}
async function saveMonth(root, month, data) {
  validateMonth(month, data);
  const dir = monthDir(root, month);
  const file = path.join(dir, month.replace('-', '') + '.json');
  await writeJson(dir, file, data);
}
module.exports = { monthDir, previousMonth, blank, blankParameters, loadParameters, saveParameters, loadMonth, saveMonth };
