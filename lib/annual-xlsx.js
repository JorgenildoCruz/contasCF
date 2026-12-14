'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('exceljs'), require('./annual-core'));
  else root.annualXlsx = factory(root.ExcelJS, root.annualCore);
})(typeof globalThis === 'object' ? globalThis : this, (ExcelJS, { monthNames }) => {

async function annualWorkbook(report, type) {
  if (!['income', 'expense'].includes(type)) throw new Error('Tipo de análise inválido.');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(type === 'income' ? 'Receitas' : 'Despesas');
  sheet.views = [{ state: 'frozen', xSplit: 1, ySplit: 2 }];
  sheet.columns = [{ width: 35 }, ...Array.from({ length: 14 }, () => ({ width: 15 }))];
  const header = (title, average = false) => {
    sheet.addRow([title]);
    const row = sheet.addRow(['Descrição', ...monthNames, 'Total', ...(average ? ['Média mensal'] : [])]);
    row.font = { bold: true };
  };
  const rows = (items, average = false) => {
    for (const item of items) {
      const row = sheet.addRow([item.name, ...item.months.map(n => n / 100), item.total / 100, ...(average ? [item.average == null ? null : item.average / 100] : [])]);
      for (let i = 2; i <= row.cellCount; i++) row.getCell(i).numFmt = '#,##0.00;-#,##0.00;"-"';
      row.getCell(14).font = { bold: true };
      if (average) row.getCell(15).font = { bold: true };
    }
  };
  const totalRow = items => {
    const months = Array.from({ length: 12 }, (_, i) => items.reduce((sum, item) => sum + item.months[i], 0));
    rows([{ name: 'Total', months, total: months.reduce((sum, value) => sum + value, 0) }]);
    sheet.lastRow.font = { bold: true };
  };
  if (type === 'income') {
    header(`Taxas de manutenção - ${report.year}`); rows(report.maintenanceRows);
    totalRow(report.maintenanceRows);
    sheet.addRow([]);
    header(`Outras receitas - ${report.year}`); rows(report.incomeRows);
    totalRow(report.incomeRows);
    sheet.addRow(['Taxas antigas sem referência utilizam o mês do lançamento.']);
  } else {
    header(`Despesas - ${report.year}`, true); rows(report.expenseRows, true);
    rows([{ name: 'Total', months: report.monthlyTotals, total: report.total, average: report.average }], true);
    sheet.lastRow.font = { bold: true };
    sheet.addRow([]);
    sheet.addRow(['Meses com despesas', report.expenseMonthCount]);
    sheet.addRow(['Publicadores ativos considerados', report.publisherOverride === null && report.missingPublishers ? 'Não informado' : report.publishers]);
    sheet.addRow(['Publicadores cadastrados (soma informada)', report.registeredPublishers]);
    sheet.addRow(['Congregações sem quantidade informada', report.missingPublishers]);
    sheet.addRow(['Ajuste (%)', report.adjustment]);
    sheet.addRow(['Média ajustada (R$)', report.adjusted == null ? null : report.adjusted / 100]).getCell(2).numFmt = '#,##0.00';
    sheet.addRow(['Custo por publicador (R$)', report.perPublisher == null ? 'Indisponível' : report.perPublisher / 100]).getCell(2).numFmt = '#,##0.00';
  }
  return workbook.xlsx.writeBuffer();
}
return { annualWorkbook };
});
