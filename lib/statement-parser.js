function parseStatementPages(pages, month) {
  let columns, currentDate = '', foundHeader = false;
  const entries = [], availableMonths = new Set();
  for (const [pageIndex, page] of pages.entries()) {
    const items = page.filter(item => item.str && item.str.trim()).map(item => ({ text: item.str.trim(), x: item.transform[4], y: item.transform[5] }));
    const header = ['Data', 'Histórico', 'Docto.', 'Crédito (R$)', 'Débito (R$)', 'Saldo (R$)'].map(name => items.find(i => i.text === name));
    if (header.every(Boolean)) {
      columns = header.map(i => i.x);
      if (!columns.every((x, i) => i === 0 || x > columns[i - 1])) throw new Error(`Colunas inválidas na página ${pageIndex + 1}.`);
      foundHeader = true;
    }
    if (!columns) throw new Error('Formato de extrato não reconhecido: cabeçalho de colunas ausente.');
    const top = header.every(Boolean) ? header[0].y - 4 : 735;
    const footer = items.filter(i => i.text.startsWith('Os dados acima') || (i.text === 'Total' && Math.abs(i.x - columns[1]) < 3)).reduce((n, i) => Math.max(n, i.y), 0);
    const inColumn = (i, n) => i.x >= columns[n] - 3 && i.x < (columns[n + 1] ?? Infinity) - 3;
    const body = items.filter(i => i.y < top && i.y > footer + 5);
    if (body.some(i => (inColumn(i, 3) || inColumn(i, 4)) && !/^R\$\s*-?[\d.]+,\d{2}$/.test(i.text)))
      throw new Error(`Valor de crédito ou débito não reconhecido na página ${pageIndex + 1}.`);
    const anchors = body.filter(i => (inColumn(i, 3) || inColumn(i, 4)) && /^R\$\s*-?[\d.]+,\d{2}$/.test(i.text)).sort((a, b) => b.y - a.y);
    if (anchors.some((anchor, i) => i && Math.abs(anchors[i - 1].y - anchor.y) < 3))
      throw new Error(`Valores ambíguos na página ${pageIndex + 1}.`);
    if (!anchors.length && body.some(i => inColumn(i, 2)))
      throw new Error(`Movimentação sem valor reconhecido na página ${pageIndex + 1}.`);
    for (const [index, anchor] of anchors.entries()) {
      const upper = index ? (anchors[index - 1].y + anchor.y) / 2 : top;
      const lower = index + 1 < anchors.length ? (anchors[index + 1].y + anchor.y) / 2 : footer + 5;
      const row = body.filter(i => i.y <= upper && i.y > lower);
      const balanceRows = row.filter(i => inColumn(i, 1) && /^Saldo (Anterior|do Dia)$/i.test(i.text));
      const dates = row.filter(i => inColumn(i, 0) && /^\d{2}\/\d{2}\/\d{4}$/.test(i.text)
        && !balanceRows.some(balance => Math.abs(balance.y - i.y) < 3)).sort((a, b) => b.y - a.y);
      if (dates.length > 1) throw new Error(`Datas ambíguas na página ${pageIndex + 1}.`);
      if (dates.length) {
        const [day, m, year] = dates[0].text.split('/');
        currentDate = `${year}-${m}-${day}`;
        if (Number.isNaN(Date.parse(currentDate)) || new Date(currentDate).toISOString().slice(0, 10) !== currentDate) throw new Error(`Data inválida na página ${pageIndex + 1}.`);
      }
      const docs = row.filter(i => inColumn(i, 2));
      const description = row.filter(i => inColumn(i, 1) && !/^Saldo (Anterior|do Dia)$/i.test(i.text)).sort((a, b) => b.y - a.y || a.x - b.x).map(i => i.text).join(' ');
      if (!currentDate || docs.length !== 1 || !description) throw new Error(`Movimentação ambígua na página ${pageIndex + 1}; confira o PDF antes de importar.`);
      const value = anchor.text.replace(/^R\$\s*/, '').replaceAll('.', '').replace(',', '.');
      const amount = Math.round(Math.abs(Number(value)) * 100);
      const type = inColumn(anchor, 3) ? 'income' : 'expense';
      if (!Number.isSafeInteger(amount) || !amount || (type === 'income' && Number(value) < 0)) throw new Error(`Valor inválido na página ${pageIndex + 1}.`);
      availableMonths.add(currentDate.slice(0, 7));
      if (currentDate.startsWith(month + '-')) entries.push({ date: currentDate, description, document: docs[0].text, amount, type });
    }
    const balanceDates = body.filter(i => inColumn(i, 0) && /^\d{2}\/\d{2}\/\d{4}$/.test(i.text));
    if (!anchors.length && balanceDates.length) {
      const last = balanceDates.sort((a, b) => a.y - b.y)[0].text.split('/');
      currentDate = `${last[2]}-${last[1]}-${last[0]}`;
    }
  }
  if (!foundHeader) throw new Error('Formato de extrato não reconhecido.');
  if (!entries.length) {
    const selected = month.split('-').reverse().join('/');
    const detected = [...availableMonths].sort().map(m => m.split('-').reverse().join('/'));
    const detail = detected.length
      ? ` Foram encontradas movimentações em: ${detected.join(', ')}.`
      : ' Nenhuma movimentação foi reconhecida no extrato.';
    throw new Error(`Nenhuma movimentação encontrada para ${selected}.${detail} Confira a data da movimentação e selecione o mês correspondente na tela principal.`);
  }
  return entries;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { parseStatementPages };
else globalThis.statementParser = { parseStatementPages };
