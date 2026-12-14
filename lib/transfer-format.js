'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./accounting'), require('./parameter-validation'));
  else root.transferFormat = factory(root.accounting, root.parameterValidation);
})(typeof globalThis === 'object' ? globalThis : this, ({ validateMonth }, { validateParameters }) => {
  function periodMonths(start) {
    if (typeof start !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(start)) throw new Error('Mês inválido.');
    const [year, month] = start.split('-').map(Number);
    if (![3, 6, 9, 12].includes(month)) throw new Error('O trimestre deve começar em março, junho, setembro ou dezembro.');
    return Array.from({ length: 3 }, (_, i) => {
      const index = month - 1 + i;
      const y = year + Math.floor(index / 12);
      if (y > 9999) throw new Error('Trimestre fora do intervalo permitido.');
      return `${String(y).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
    });
  }
  function yearMonths(year) {
    if (typeof year !== 'string' || !/^\d{4}$/.test(year) || year === '0000') throw new Error('Informe um ano válido com quatro dígitos.');
    return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  }
  function parseImport(content, filename, parametersContent) {
    let value;
    try { value = JSON.parse(content); }
    catch { throw new Error('O arquivo não contém JSON válido.'); }
    if (value && value.format === 'contascf-transfer') {
      if (value.version !== 1 || !Array.isArray(value.months) || ![0, 1, 3, 12].includes(value.months.length))
        throw new Error('Formato de transferência inválido ou não suportado.');
    } else if (value && value.categories) {
      value = { format: 'contascf-transfer', version: 1, parameters: value, months: [] };
    } else if (value && Array.isArray(value.entries)) {
      const match = /^(\d{4})-?(0[1-9]|1[0-2])\.json$/i.exec(filename);
      if (!match) throw new Error('O nome do arquivo mensal deve ser AAAAMM.json ou AAAA-MM.json.');
      if (parametersContent === undefined) {
        const error = new Error('Selecione também o arquivo de parâmetros correspondente às contas.');
        error.code = 'PARAMETERS_REQUIRED';
        throw error;
      }
      const parameters = parseImport(parametersContent, 'parametros.json').parameters;
      value = { format: 'contascf-transfer', version: 1, parameters, months: [{ month: `${match[1]}-${match[2]}`, data: value }] };
    } else {
      throw new Error('Arquivo de transferência não reconhecido.');
    }
    validateParameters(value.parameters);
    const seen = new Set();
    for (const entry of value.months) {
      if (!entry || typeof entry.month !== 'string' || seen.has(entry.month)) throw new Error('Meses inválidos ou duplicados no arquivo.');
      validateMonth(entry.month, entry.data);
      seen.add(entry.month);
    }
    if (value.months.length === 3 && periodMonths(value.months[0].month).some((month, i) => value.months[i].month !== month))
      throw new Error('Os meses não correspondem a um trimestre de auditoria válido.');
    if (value.months.length === 12 && yearMonths(value.months[0].month.slice(0, 4)).some((month, i) => value.months[i].month !== month))
      throw new Error('Os meses não correspondem a um ano completo de janeiro a dezembro.');
    return value;
  }
  return { periodMonths, yearMonths, parseImport };
});
