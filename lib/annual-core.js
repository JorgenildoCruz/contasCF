'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parameter-validation'));
  else root.annualCore = factory(root.parameterValidation);
})(typeof globalThis === 'object' ? globalThis : this, ({ validateParameters }) => {

const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const order = (a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true });
function sumSafe(values) {
  return values.reduce((total, value) => {
    const result = total + value;
    if (!Number.isSafeInteger(result)) throw new Error('A soma anual excede o limite permitido.');
    return result;
  }, 0);
}

async function annualAnalysis(storage, year, adjustment = 0, publisherOverride = null) {
  if (!Number.isInteger(year) || year < 1 || year > 9999) throw new Error('Informe um ano válido.');
  if (typeof adjustment !== 'number' || !Number.isFinite(adjustment) || adjustment < -100 || adjustment > 10000)
    throw new Error('Informe um percentual de ajuste entre -100 e 10000.');
  if (publisherOverride !== null && (!Number.isSafeInteger(publisherOverride) || publisherOverride < 0))
    throw new Error('Informe uma quantidade válida de publicadores.');
  const { data: parameters } = await storage.loadParameters();
  validateParameters(parameters);
  const yearText = String(year).padStart(4, '0');
  const years = await storage.years();
  const maintenance = new Map((parameters.congregations || []).map(c => [`id:${c.id}`, { name: c.name, months: Array(12).fill(0) }]));
  const categoryRows = type => new Map(parameters.categories[type].filter(c => type !== 'income' || !c.maintenanceFee).map(c => [`id:${c.id}`, { name: c.description, months: Array(12).fill(0) }]));
  const otherIncome = categoryRows('income'), expenses = categoryRows('expense'), expenseMonths = new Set();
  const categoryFor = entry => (parameters.categories[entry.type] || []).find(c => entry.categoryId ? c.id === entry.categoryId : c.description === entry.category);
  function add(map, key, name, index, amount) {
    if (!map.has(key)) map.set(key, { name, months: Array(12).fill(0) });
    const row = map.get(key);
    row.months[index] += amount;
    if (!Number.isSafeInteger(row.months[index])) throw new Error('A soma anual excede o limite permitido.');
  }
  for (const y of years) {
    for (let m = 1; m <= 12; m++) {
      const month = `${y}-${String(m).padStart(2, '0')}`;
      const loaded = await storage.loadMonth(month);
      if (!loaded.exists) continue;
      for (const entry of loaded.data.entries) {
        if (entry.type === 'transfer') continue;
        const category = categoryFor(entry);
        const isMaintenance = entry.type === 'income' && (entry.maintenanceFee === true || !!category?.maintenanceFee);
        if (isMaintenance) {
          const reference = entry.referenceMonth || month;
          if (reference.slice(0, 4) !== yearText) continue;
          const congregation = (parameters.congregations || []).find(c => c.id === entry.congregationId);
          const key = entry.congregationId ? `id:${entry.congregationId}` : 'unassigned';
          const name = congregation?.name || (entry.congregationId ? `${entry.congregationName || 'Congregação removida'} (cadastro removido)` : 'Sem congregação informada');
          add(maintenance, key, name, Number(reference.slice(5, 7)) - 1, entry.amount);
        } else if (y === yearText) {
          const index = m - 1;
          const key = category ? `id:${category.id}` : `name:${entry.category}`;
          if (entry.type === 'income') add(otherIncome, key, category?.description || entry.category, index, entry.amount);
          else {
            add(expenses, key, category?.description || entry.category, index, entry.amount);
            expenseMonths.add(index);
          }
        }
      }
    }
  }
  const makeRows = map => [...map.values()].sort(order).map(row => ({ ...row, total: sumSafe(row.months) }));
  const maintenanceRows = makeRows(maintenance), incomeRows = makeRows(otherIncome);
  for (const rows of [maintenanceRows, incomeRows]) {
    for (let i = 0; i < 12; i++) sumSafe(rows.map(row => row.months[i]));
    sumSafe(rows.map(row => row.total));
  }
  const expenseRows = makeRows(expenses).map(row => ({ ...row, average: expenseMonths.size ? row.total / expenseMonths.size : null }));
  const monthlyTotals = Array.from({ length: 12 }, (_, i) => sumSafe(expenseRows.map(row => row.months[i])));
  const total = sumSafe(monthlyTotals), average = expenseMonths.size ? total / expenseMonths.size : null;
  const congregations = parameters.congregations || [];
  const registeredPublishers = congregations.reduce((n, c) => n + (c.publishers ?? 0), 0);
  if (!Number.isSafeInteger(registeredPublishers)) throw new Error('O total de publicadores excede o limite permitido.');
  const missingPublishers = congregations.filter(c => c.publishers == null).length;
  const publishers = publisherOverride ?? registeredPublishers;
  const publishersAvailable = publisherOverride !== null || !missingPublishers;
  const adjusted = average == null ? null : average * (1 + adjustment / 100);
  return { year, maintenanceRows, incomeRows, expenseRows, monthlyTotals, total, expenseMonthCount: expenseMonths.size, average, adjustment, adjusted, registeredPublishers, publishers, missingPublishers, publisherOverride, perPublisher: adjusted == null || !publishers || !publishersAvailable ? null : adjusted / publishers };
}
return { annualAnalysis, monthNames };
});
