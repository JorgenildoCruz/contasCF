'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./secret-format'));
  else root.parameterValidation = factory(root.secretFormat);
})(typeof globalThis === 'object' ? globalThis : this, ({ validateSecret }) => {
  function validateParameters(data) {
    if (data?.statementPassword !== undefined && data.statementPassword !== null && !validateSecret(data.statementPassword))
      throw new Error('Senha do extrato criptografada inválida.');
    if (!data || !data.categories || !['income', 'expense'].every(type => Array.isArray(data.categories[type]) &&
      data.categories[type].every(c => c && typeof c.id === 'string' && typeof c.description === 'string' && c.description.trim() && typeof c.letter === 'string' && /^[A-Z]$/.test(c.letter) && (c.indicateCongregation === undefined || typeof c.indicateCongregation === 'boolean') && (c.fixedExpense === undefined || typeof c.fixedExpense === 'boolean') && (c.maintenanceFee === undefined || typeof c.maintenanceFee === 'boolean'))) ||
      !['congregation', 'city', 'state', 'address'].every(key => typeof data[key] === 'string'))
      throw new Error('Classificações inválidas. Informe descrição e uma letra de A a Z.');
    const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
    if (data.documentCategories !== undefined) {
      const ids = new Set();
      if (!Array.isArray(data.documentCategories) || data.documentCategories.some(c =>
        !c || typeof c.id !== 'string' || !c.id || ids.has(c.id) || !ids.add(c.id) ||
        typeof c.description !== 'string' || !c.description.trim() || !Number.isSafeInteger(c.priority)))
        throw new Error('Classificações de documentos inválidas. Informe descrição e prioridade inteira.');
    }
    if (data.maintenancePerPublisher != null && !nonnegative(data.maintenancePerPublisher)) throw new Error('Taxa por publicador inválida.');
    if (data.futureReserves !== undefined) {
      const ids = new Set();
      const validDate = value => value === '' || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
      if (!Array.isArray(data.futureReserves) || data.futureReserves.some(r =>
        !r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || !ids.add(r.id) ||
        typeof r.name !== 'string' || !r.name.trim() || typeof r.active !== 'boolean' ||
        !validDate(r.startDate) || !validDate(r.endDate) ||
        (r.startDate && r.endDate && r.endDate < r.startDate)))
        throw new Error('Dados da reserva futura inválidos. Informe nome, situação e período válido.');
    }
    if (data.congregations !== undefined) {
      const ids = new Set();
      const days = ['', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];
      const time = value => typeof value === 'string' && (value === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(value));
      if (!Array.isArray(data.congregations) || data.congregations.some(c => {
        if (!c || typeof c.id !== 'string' || !c.id || ids.has(c.id)) return true;
        ids.add(c.id);
        return typeof c.name !== 'string' || !c.name.trim() || typeof c.number !== 'string' || typeof c.accountHolder !== 'string' ||
          (c.publishers !== null && !nonnegative(c.publishers)) || (c.maintenance !== null && !nonnegative(c.maintenance)) ||
          !c.midweek || !c.weekend || !days.includes(c.midweek.day) || !days.includes(c.weekend.day) || !time(c.midweek.time) || !time(c.weekend.time) ||
          (c.publishers !== null && data.maintenancePerPublisher != null && !Number.isSafeInteger(c.publishers * data.maintenancePerPublisher));
      })) throw new Error('Dados de congregação inválidos.');
    }
  }
  return { validateParameters };
});
