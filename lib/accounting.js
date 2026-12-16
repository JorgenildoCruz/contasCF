'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../renderer/receipt-math'));
  else root.accounting = factory(root.receiptMath);
})(typeof globalThis === 'object' ? globalThis : this, receiptMath => {
const accounts = ['donations', 'bank', 'other'];
const labels = { donations: 'Donativos', bank: 'Conta bancária/cofre', other: 'Outra' };
const empty = () => ({ donations: 0, bank: 0, other: 0 });

function summary(data) {
  const incoming = empty(), outgoing = empty();
  const categories = { income: Object.create(null), expense: Object.create(null) };
  for (const entry of data.entries) {
    if (entry.type === 'transfer') {
      outgoing[entry.account] += entry.amount;
      incoming[entry.destination] += entry.amount;
    } else {
      (entry.type === 'income' ? incoming : outgoing)[entry.account] += entry.amount;
      const group = categories[entry.type];
      group[entry.category] = (group[entry.category] || 0) + entry.amount;
    }
  }
  const closing = Object.fromEntries(accounts.map(a => [a, data.opening[a] + incoming[a] - outgoing[a]]));
  const manual = data.reserveMovements
    ? data.reserveMovements.reduce((n, m) => n + (m.type === 'increase' ? m.amount : -m.amount), 0)
    : data.reserveIncrease;
  const reserve = data.reserveOpening + manual - data.entries.reduce((n, e) => n + (e.reserveUsed || 0), 0);
  const reserveOpenings = data.reserveOpenings || {};
  const reserveBalances = Object.create(null);
  for (const [reserveId, amount] of Object.entries(reserveOpenings)) reserveBalances[reserveId] = amount;
  for (const movement of data.reserveMovements || []) {
    if (!movement.reserveId) continue;
    reserveBalances[movement.reserveId] = (reserveBalances[movement.reserveId] || 0) + (movement.type === 'increase' ? movement.amount : -movement.amount);
  }
  for (const entry of data.entries) {
    if (entry.reserveId && entry.reserveUsed) reserveBalances[entry.reserveId] = (reserveBalances[entry.reserveId] || 0) - entry.reserveUsed;
  }
  const namedReserve = Object.values(reserveBalances).reduce((n, amount) => n + amount, 0);
  const reserveUsedWithoutName = data.entries.reduce((n, e) => n + (e.reserveId ? 0 : (e.reserveUsed || 0)), 0);
  const movementsWithoutName = (data.reserveMovements || []).reduce((n, m) => n + (!m.reserveId ? (m.type === 'increase' ? m.amount : -m.amount) : 0), 0);
  const legacyReserve = data.reserveOpening + (data.reserveMovements ? movementsWithoutName : data.reserveIncrease) - reserveUsedWithoutName;
  return { incoming, outgoing, closing, categories, reserve: legacyReserve + namedReserve, reserveBalances, legacyReserve, total: accounts.reduce((n, a) => n + closing[a], 0) };
}

function validateMonth(month, data) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês inválido.');
  const money = n => Number.isSafeInteger(n);
  const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  if (!data || !Array.isArray(data.entries) || !data.opening || accounts.some(a => !money(data.opening[a])) ||
      !money(data.reserveOpening) || !money(data.reserveIncrease) || data.reserveOpening < 0 || data.reserveIncrease < 0)
    throw new Error('Dados de saldo inválidos.');
  if (data.reserveOpenings !== undefined) {
    if (!data.reserveOpenings || typeof data.reserveOpenings !== 'object' || Array.isArray(data.reserveOpenings) ||
        Object.values(data.reserveOpenings).some(amount => !money(amount) || amount < 0))
      throw new Error('Saldos iniciais das reservas inválidos.');
  }
  for (const e of data.entries) {
    if ((e.referenceMonth !== undefined && (typeof e.referenceMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(e.referenceMonth))) ||
        (e.maintenanceFee !== undefined && typeof e.maintenanceFee !== 'boolean'))
      throw new Error('Referência da taxa de manutenção inválida.');
    if (!validDate(e.date) || !e.date.startsWith(month + '-') || !['income', 'expense', 'transfer'].includes(e.type) || !accounts.includes(e.account) ||
        !money(e.amount) || e.amount <= 0 || !e.description?.trim() || !e.document?.trim() ||
        (e.type !== 'transfer' && !e.category?.trim()) ||
        (e.type === 'transfer' && (!accounts.includes(e.destination) || e.destination === e.account)) ||
        !money(e.reserveUsed || 0) || (e.reserveUsed || 0) < 0 || (e.reserveUsed || 0) > e.amount ||
        (e.type !== 'expense' && e.reserveUsed) || !Array.isArray(e.receipts))
      throw new Error('Há um lançamento com dados inválidos. Confira data, valor, documento, classificação e contas.');
    for (const r of e.receipts) {
      if (!r.company?.trim() || !r.document?.trim() || !validDate(r.date) || !r.description?.trim() || !money(r.amount) || r.amount <= 0)
        throw new Error('Confira os dados dos comprovantes associados.');
      if (r.difference != null && (!r.difference || typeof r.difference.description !== 'string' || !r.difference.description.trim() ||
          !money(r.difference.amount) || r.difference.amount === 0 || !money(receiptMath.adjustedAmount(r)) || receiptMath.adjustedAmount(r) < 0))
        throw new Error('Confira o histórico e o valor da diferença do comprovante.');
    }
    if (!money(receiptMath.total(e.receipts))) throw new Error('A soma dos comprovantes excede o limite permitido.');
  }
  if (data.reserveMovements && (!Array.isArray(data.reserveMovements) || data.reserveMovements.some(m =>
    !m.id || !['increase', 'decrease'].includes(m.type) || !validDate(m.date) || !m.date.startsWith(month + '-') ||
    !m.description?.trim() || !money(m.amount) || m.amount <= 0))) throw new Error('Movimentação da reserva inválida.');
  if (data.documents !== undefined) {
    const ids = new Set();
    if (!Array.isArray(data.documents) || data.documents.some(d =>
      !d || typeof d.id !== 'string' || !d.id || ids.has(d.id) || !ids.add(d.id) ||
      typeof d.categoryId !== 'string' || !d.categoryId ||
      typeof d.category !== 'string' || !d.category.trim() || !Number.isSafeInteger(d.priority) ||
      typeof d.description !== 'string' || !d.description.trim() ||
      !d.attachment || typeof d.attachment.name !== 'string' || !/\.(pdf|png|jpe?g)$/i.test(d.attachment.name) ||
      typeof d.attachment.data !== 'string' || !d.attachment.data ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(d.attachment.data) ||
      d.attachment.data.length > Math.ceil(20 * 1024 * 1024 / 3) * 4))
      throw new Error('Documento mensal inválido. Confira classificação, histórico e arquivo.');
  }
  if (summary(data).reserve < 0) throw new Error('As baixas da reserva excedem o saldo disponível.');
}

return { accounts, labels, summary, validateMonth };
});
