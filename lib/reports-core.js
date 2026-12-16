'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('pdf-lib'), require('./accounting'), require('../renderer/ordering'));
  else root.reportCore = factory(root.PDFLib, root.accounting, root.entryOrdering);
})(typeof globalThis === 'object' ? globalThis : this, (pdfLib, accounting, ordering) => {
const { PDFDocument, StandardFonts, PDFName, PDFString, PDFHexString, PDFDict, PDFBool } = pdfLib;
const { accounts, summary } = accounting;
const { sortEntries } = ordering;

const money = n => (n / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = d => d ? d.split('-').reverse().join('/') : '';
const safe = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'sem-documento';
const sortedReceipts = receipts => [...receipts].sort((a, b) => a.date.localeCompare(b.date) || a.document.localeCompare(b.document, 'pt-BR', { numeric: true }));

function draw(page, font, value, x, y, width, size = 8, right = false) {
  const text = String(value ?? '');
  if (!text) return;
  const textWidth = font.widthOfTextAtSize(text, size);
  if (textWidth > width) throw new Error(`O texto não cabe no modelo: "${text}". Abrevie-o e tente novamente.`);
  page.drawText(text, { x: right ? x + width - textWidth : x, y, size, font });
}
function singleLine(text, font, width, size) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (font.widthOfTextAtSize(clean, size) <= width) return clean;
  let shortened = clean;
  while (shortened && font.widthOfTextAtSize(`${shortened}...`, size) > width) shortened = shortened.slice(0, -1);
  if (!shortened) throw new Error('O texto não cabe na linha do S-26.');
  return `${shortened.trimEnd()}...`;
}
function detailLine(text, amount, font, document = '') {
  const width = 184, size = 8, indent = '     ', value = `R$ ${money(Math.abs(amount))}`;
  const suffix = document ? ` - ${document.replace(/\s+/g, ' ').trim()}` : '';
  const available = width - font.widthOfTextAtSize(indent + suffix + '  ' + value, size);
  if (available <= 0) throw new Error('O número do documento e o valor não cabem na linha de comprovante do S-26.');
  const description = singleLine(text, font, available, size) + suffix;
  const spaceWidth = font.widthOfTextAtSize(' ', size);
  const remaining = width - font.widthOfTextAtSize(indent + description + value, size);
  return indent + description + ' '.repeat(Math.max(2, Math.floor(remaining / spaceWidth))) + value;
}
function wrapReceipt(text, font, width, size) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    let remaining = word;
    while (remaining) {
      const prefix = line ? `${line} ` : '';
      if (font.widthOfTextAtSize(prefix + remaining, size) <= width) {
        line = prefix + remaining;
        break;
      }
      if (line) { lines.push(line); line = ''; continue; }
      let end = 0;
      for (const character of remaining) {
        if (font.widthOfTextAtSize(remaining.slice(0, end) + character, size) > width) break;
        end += character.length;
      }
      if (!end) throw new Error('Não é possível ajustar a descrição ao formulário S-24.');
      lines.push(remaining.slice(0, end));
      remaining = remaining.slice(end);
    }
  }
  if (line) lines.push(line);
  return lines;
}
async function loadTemplate(templates, name) {
  try { return await PDFDocument.load(await templates(name)); }
  catch (error) { throw new Error(`Não foi possível abrir o modelo ${name}: ${error.message}`); }
}
function registerWidgets(doc, page, suffix = '') {
  const form = doc.getForm(), fields = form.acroForm.normalizedEntries().Fields;
  const annotations = page.node.Annots();
  for (let i = 0; i < annotations.size(); i++) {
    const ref = annotations.get(i), widget = doc.context.lookup(ref);
    if (widget.get(PDFName.of('Subtype'))?.toString() !== '/Widget') continue;
    const name = widget.lookup(PDFName.of('T'))?.decodeText();
    if (!name) throw new Error('O modelo contém um campo sem nome.');
    if (suffix) widget.set(PDFName.of('T'), PDFString.of(name + suffix));
    fields.push(ref);
  }
}
function setCalculation(doc, field, script) {
  const dict = field.acroField.dict;
  let actions = dict.lookupMaybe(PDFName.of('AA'), PDFDict);
  if (!actions) {
    actions = doc.context.obj({});
    dict.set(PDFName.of('AA'), actions);
  }
  actions.set(PDFName.of('C'), doc.context.obj({ S: 'JavaScript', JS: PDFString.of(script) }));
}
function setValues(doc, values, numeric, font) {
  const form = doc.getForm();
  for (const [name, value] of Object.entries(values)) form.getTextField(name).setText(String(value));
  for (const [name, cents] of Object.entries(numeric)) form.getTextField(name).setText(money(cents));
  form.updateFieldAppearances(font);
  // Keep the PDF appearance localized while leaving a numeric value for the model's calculations.
  for (const [name, cents] of Object.entries(numeric)) {
    form.getTextField(name).acroField.setValue(PDFHexString.fromText((cents / 100).toFixed(2)));
  }
  form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.False);
}
function putMoney(page, font, value, x, y, width = 48) {
  draw(page, font, money(value), x, y, width, 7, true);
}
async function sheet(data, month, templates, detailed) {
  const doc = await loadTemplate(templates, 'S-26_T.pdf');
  registerWidgets(doc, doc.getPage(0));
  registerWidgets(doc, doc.getPage(1));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [];
  for (const e of sortEntries(data.entries)) {
    lines.push({ text: singleLine(e.description, font, 184, 8), entry: e });
    if (detailed) for (const r of sortedReceipts(e.receipts)) {
      lines.push({ text: detailLine(r.company, r.amount, font, r.document), detail: true });
      if (r.difference) {
        const adjustment = `Diferença (${r.difference.amount < 0 ? 'redução' : 'acréscimo'}): ${r.difference.description}`;
        lines.push({ text: detailLine(adjustment, r.difference.amount, font), detail: true });
      }
    }
  }
  const chunks = [];
  while (lines.length) chunks.push(lines.splice(0, 52));
  if (!chunks.length) chunks.push([]);
  for (let i = 1; i < chunks.length; i++) {
    const source = await loadTemplate(templates, 'S-26_T.pdf');
    const [page] = await doc.copyPages(source, [0]);
    doc.insertPage(i, page);
    registerWidgets(doc, page, `_pagina${i + 1}`);
  }
  const values = {}, numeric = {};
  const pageTotals = [];
  for (const [pageIndex, chunk] of chunks.entries()) {
    const suffix = pageIndex ? `_pagina${pageIndex + 1}` : '';
    const header = [data.congregation, data.city, data.state, month.split('-').reverse().join('/')];
    const form = doc.getForm();
    accounts.forEach((_, accountIndex) => {
      for (const offset of [0, 53]) {
        for (let n = 1; n <= 52; n++) {
          form.getTextField(`${901 + accountIndex}_${n + offset}_S26Value${suffix}`).setFontSize(8);
        }
      }
      form.getTextField(`${901 + accountIndex}_53_S26TotalValue${suffix}`).setFontSize(8);
      form.getTextField(`${901 + accountIndex}_106_S26TotalValue${suffix}`).setFontSize(8);
    });
    header.forEach((value, i) => {
      const name = `900_${i + 1}_Text_C${suffix}`, field = form.getTextField(name);
      field.setFontSize(10);
      const width = field.acroField.getWidgets()[0].getRectangle().width - 2;
      values[name] = singleLine(value || '', font, width, 10);
    });
    const totals = Object.fromEntries(accounts.map(a => [a, { income: 0, expense: 0 }]));
    chunk.forEach((line, i) => {
      const n = i + 1;
      form.getTextField(`900_${n + 58}_Text${suffix}`).setFontSize(8);
      values[`900_${n + 58}_Text${suffix}`] = line.text;
      if (!line.entry) return;
      const e = line.entry;
      form.getTextField(`900_${n + 6}_Text_C${suffix}`).setFontSize(10);
      form.getTextField(`900_${n + 110}_Text_C${suffix}`).setFontSize(10);
      values[`900_${n + 6}_Text_C${suffix}`] = e.date.slice(-2);
      values[`900_${n + 110}_Text_C${suffix}`] = e.categoryLetter || '';
      const add = (account, type) => {
        const prefix = 901 + accounts.indexOf(account);
        const name = `${prefix}_${n + (type === 'expense' ? 53 : 0)}_S26Value${suffix}`;
        const amountField = form.getTextField(name);
        amountField.setFontSize(8);
        const width = amountField.acroField.getWidgets()[0].getRectangle().width - 2;
        if (font.widthOfTextAtSize(money(e.amount), 8) > width) throw new Error('O valor do lançamento não cabe na coluna do S-26.');
        numeric[name] = e.amount;
        totals[account][type] += e.amount;
      };
      if (e.type === 'transfer') {
        add(e.account, 'expense'); add(e.destination, 'income');
      } else add(e.account, e.type);
    });
    accounts.forEach((account, index) => {
      for (const [type, number] of [['income', 53], ['expense', 106]]) {
        const name = `${901 + index}_${number}_S26TotalValue${suffix}`;
        form.getTextField(name).setFontSize(8);
        const width = form.getTextField(name).acroField.getWidgets()[0].getRectangle().width - 2;
        if (font.widthOfTextAtSize(money(totals[account][type]), 8) > width) throw new Error('O total da página não cabe na coluna do S-26.');
        numeric[name] = totals[account][type];
        const inputOffset = type === 'income' ? 0 : 53;
        const names = Array.from({ length: 52 }, (_, i) => `${901 + index}_${i + 1 + inputOffset}_S26Value${suffix}`);
        setCalculation(doc, doc.getForm().getTextField(name), `var names=${JSON.stringify(names)}, total=0; for(var i=0;i<names.length;i++){total+=Number(this.getField(names[i]).value)||0;} event.value=Math.round(total*100)/100;`);
      }
    });
    pageTotals.push(suffix);
  }
  const s = summary(data);
  const form = doc.getForm();
  accounts.forEach((a, i) => {
    const [opening, incoming, outgoing, closing] = [[29, 30, 31, 32], [33, 34, 35, 36], [38, 39, 40, 41]][i];
    numeric[`904_${opening}_S26Amount`] = data.opening[a];
    numeric[`904_${incoming}_S26TotalAmount`] = s.incoming[a];
    numeric[`904_${outgoing}_S26TotalAmount`] = s.outgoing[a];
    numeric[`904_${closing}_S26TotalAmount`] = s.closing[a];
    for (const [field, col] of [[incoming, 53], [outgoing, 106]]) {
      const names = pageTotals.map(suffix => `${901 + i}_${col}_S26TotalValue${suffix}`);
      setCalculation(doc, doc.getForm().getTextField(`904_${field}_S26TotalAmount`), `var names=${JSON.stringify(names)}, total=0; for(var i=0;i<names.length;i++){total+=Number(this.getField(names[i]).value)||0;} event.value=Math.round(total*100)/100;`);
    }
  });
  form.getTextField('904_28_Text_C').setFontSize(10);
  values['904_28_Text_C'] = month.split('-').reverse().join('/');
  numeric['904_42_S26TotalAmount'] = s.total;
  const field = (number, total = false) => `904_${number}_S26${total ? 'Total' : ''}Amount`;
  const val = name => `(Number(this.getField("${name}").value)||0)`;
  const sum = names => names.map(val).join('+');
  const calc = {
    5: sum([2, 3, 4].map(n => field(n))),
    20: sum([7, 9, 11, 13, 15, 17, 19].map(n => field(n))),
    23: `${val(field(5, true))}-${sum([field(20, true), field(21), field(22)])}`,
    27: sum([24, 25, 26].map(n => field(n))),
    32: `${val(field(29))}+${val(field(30, true))}-${val(field(31, true))}`,
    36: `${val(field(33))}+${val(field(34, true))}-${val(field(35, true))}`,
    41: `${val(field(38))}+${val(field(39, true))}-${val(field(40, true))}`,
    42: sum([32, 36, 41].map(n => field(n, true))),
    47: sum([44, 45, 46].map(n => field(n))),
    54: sum([49, 51, 53].map(n => field(n))),
    56: `${val(field(47, true))}-${sum([field(54, true), field(55)])}`
  };
  for (const [number, expression] of Object.entries(calc)) {
    setCalculation(doc, doc.getForm().getTextField(field(number, true)), `event.value=Math.round((${expression})*100)/100;`);
  }
  const co = doc.catalog.AcroForm().lookup(PDFName.of('CO'));
  const firstSix = co.asArray().slice(0, 6);
  const additional = pageTotals.slice(1).flatMap(suffix => accounts.flatMap((_, i) => [53, 106].map(n => doc.getForm().getTextField(`${901 + i}_${n}_S26TotalValue${suffix}`).ref)));
  const remaining = [5, 20, 23, 27, 30, 31, 32, 34, 35, 36, 39, 40, 41, 42, 47, 54, 56].map(n => doc.getForm().getTextField(field(n, true)).ref);
  doc.catalog.AcroForm().set(PDFName.of('CO'), doc.context.obj([...firstSix, ...additional, ...remaining]));
  setValues(doc, values, numeric, font);
  return doc.save();
}
function expenseReportRows(data, expenseCategories) {
  const grouped = new Map();
  for (const entry of data.entries.filter(e => e.type === 'expense')) {
    const category = entry.categoryId
      ? expenseCategories.find(c => c.id === entry.categoryId)
      : expenseCategories.find(c => c.description === entry.category);
    const row = grouped.get(entry.category) || { name: entry.category, amount: 0, fixed: false };
    row.amount += entry.amount;
    row.fixed ||= !!category?.fixedExpense;
    grouped.set(entry.category, row);
  }
  const rows = [...grouped.values()].sort((a, b) => Number(b.fixed) - Number(a.fixed) || b.amount - a.amount || a.name.localeCompare(b.name, 'pt-BR'));
  if (rows.length <= 13) return rows;
  const others = rows.filter(row => row.name.toLocaleLowerCase('pt-BR') === 'outras despesas');
  const remaining = rows.filter(row => !others.includes(row));
  const shown = remaining.slice(0, 12);
  const amount = [...remaining.slice(12), ...others].reduce((sum, row) => sum + row.amount, 0);
  return [...shown, { name: 'Outras despesas', amount }];
}
async function monthlyReport(data, month, templates, expenseCategories = [], futureReserves = []) {
  const doc = await loadTemplate(templates, 'S-44_T.pdf');
  registerWidgets(doc, doc.getPage(0));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const field of doc.getForm().getFields()) field.setFontSize(8);
  const s = summary(data);
  const values = { '900_1_Text': data.address, '900_2_Text': month.split('-').reverse().join('/') }, numeric = {};
  const total = obj => Object.values(obj).reduce((a, b) => a + b, 0);
  const income = Object.entries(s.categories.income).sort(), expenses = expenseReportRows(data, expenseCategories);
  if (income.length > 8) throw new Error('O S-44 comporta até 8 classificações de entrada. Reduza as classificações para gerar o relatório.');
  income.forEach(([name, value], i) => { values[`900_${4 + 2 * i}_Text`] = name; numeric[`901_${5 + 2 * i}_S44Rec`] = value; });
  expenses.forEach(({ name, amount }, i) => { values[`900_${21 + 2 * i}_Text`] = name; numeric[`901_${22 + 2 * i}_S44Ex`] = amount; });
  const opening = accounts.reduce((n, a) => n + data.opening[a], 0);
  Object.assign(numeric, {
    '901_3_S44BOM': opening, '901_20_S44TotalRec': total(s.categories.income),
    '901_47_S44TotalEx': total(s.categories.expense),
    '901_48_S44SurDef': total(s.categories.income) - total(s.categories.expense),
    '901_49_S44EOM': s.total, '901_51_S44Spec': s.reserve,
    '901_54_S44TotalSpec': s.reserve, '901_55_S44TotalFunds': Math.max(0, s.total - s.reserve)
  });
  const reserveItems = futureReserves
    .filter(reserve => reserve.active || Object.hasOwn(s.reserveBalances, reserve.id))
  const namedReserveTotal = reserveItems.reduce((sum, reserve) => sum + (s.reserveBalances[reserve.id] || 0), 0);
  const reserveNames = reserveItems.map(reserve => reserve.name);
  values['900_50_Text'] = reserveNames.length > 1
    ? `${reserveNames[0]}\n${reserveNames.slice(1).join('\n')}`
    : (reserveNames[0] || '');
  numeric['901_51_S44Spec'] = namedReserveTotal;
  numeric['901_53_S44Spec'] = s.legacyReserve;
  const fieldValue = name => `(Number(this.getField("${name}").value)||0)`;
  const sumFields = names => names.map(fieldValue).join('+');
  const calculations = {
    '901_20_S44TotalRec': sumFields(Array.from({ length: 8 }, (_, i) => `901_${5 + 2 * i}_S44Rec`)),
    '901_47_S44TotalEx': sumFields(Array.from({ length: 13 }, (_, i) => `901_${22 + 2 * i}_S44Ex`)),
    '901_48_S44SurDef': `${fieldValue('901_20_S44TotalRec')}-${fieldValue('901_47_S44TotalEx')}`,
    '901_49_S44EOM': `${fieldValue('901_3_S44BOM')}+${fieldValue('901_48_S44SurDef')}`,
    '901_54_S44TotalSpec': sumFields(['901_51_S44Spec', '901_53_S44Spec']),
    '901_55_S44TotalFunds': `Math.max(0,${fieldValue('901_49_S44EOM')}-${fieldValue('901_54_S44TotalSpec')})`
  };
  for (const [name, expression] of Object.entries(calculations))
    setCalculation(doc, doc.getForm().getTextField(name), `event.value=Math.round((${expression})*100)/100;`);
  doc.catalog.AcroForm().set(PDFName.of('CO'), doc.context.obj(Object.keys(calculations).map(name => doc.getForm().getTextField(name).ref)));
  setValues(doc, values, numeric, font);
  return doc.save();
}
async function receiptPdf(receipt, templates) {
  if (!receipt.description?.trim() || !Number.isSafeInteger(receipt.amount) || receipt.amount <= 0 || !receipt.date)
    throw new Error('Preencha data, descrição e valor do recibo.');
  const model = await loadTemplate(templates, 'S-24_T.pdf');
  const doc = await PDFDocument.create();
  const [page] = await doc.copyPages(model, [0]);
  doc.addPage(page);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const dateText = date(receipt.date);
  draw(page, font, dateText, 303.4 + (69.1 - font.widthOfTextAtSize(dateText, 8)) / 2, 190.5, 69.1);
  draw(page, font, 'X', receipt.type === 'income' ? 38.8 : 166.7, 177, 6, 7);
  const lines = wrapReceipt(receipt.description, font, 240, 8);
  if (lines.length > 3) throw new Error('A descrição do recibo é longa demais para o S-24.');
  lines.forEach((line, i) => draw(page, font, line, 38, 115.5 - i * 14.2406, 240));
  putMoney(page, font, receipt.amount, 299, 115.5, 59.5);
  putMoney(page, font, receipt.amount, 299, 72.8, 59.5);
  return doc.save();
}
async function attachmentPdf(attachment) {
  const bytes = Uint8Array.from(atob(attachment.data), character => character.charCodeAt(0));
  const ext = (/\.[^.]*$/.exec(attachment.name)?.[0] || '').toLowerCase();
  if (ext === '.pdf') {
    const pdf = await PDFDocument.load(bytes);
    if (!pdf.getPageCount()) throw new Error(`PDF vazio: ${attachment.name}`);
    return bytes;
  }
  const doc = await PDFDocument.create();
  const image = ext === '.png' ? await doc.embedPng(bytes) : ['.jpg', '.jpeg'].includes(ext) ? await doc.embedJpg(bytes) : null;
  if (!image) throw new Error(`Formato não suportado: ${attachment.name}`);
  const page = doc.addPage([595.28, 841.89]);
  const scale = Math.min(555 / image.width, 802 / image.height);
  page.drawImage(image, { x: (595.28 - image.width * scale) / 2, y: (841.89 - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
  return doc.save();
}
async function buildMonth(data, month, templates, detailed, documentCategories = [], expenseCategories = [], futureReserves = []) {
  const outputs = [
    [`01-S-26-${month}-Folha de Contas.pdf`, await sheet(data, month, templates, detailed)],
    [`02-S-44-${month}-Relatório Mensal.pdf`, await monthlyReport(data, month, templates, expenseCategories, futureReserves)]
  ];
  const documents = (data.documents || []).map(d => {
    const category = documentCategories.find(c => c.id === d.categoryId);
    return { ...d, priority: category?.priority ?? d.priority, category: category?.description ?? d.category };
  }).sort((a, b) => a.priority - b.priority || a.category.localeCompare(b.category, 'pt-BR') || a.description.localeCompare(b.description, 'pt-BR') || a.id.localeCompare(b.id));
  const documentDigits = Math.max(2, String(documents.length).length);
  for (const [i, document] of documents.entries())
    outputs.push([`03-${String(i + 1).padStart(documentDigits, '0')}-${safe(document.category)}-${safe(document.description)}.pdf`, await attachmentPdf(document.attachment)]);
  for (const e of sortEntries(data.entries)) {
    const prefix = `04-${e.date.replaceAll('-', '')}-${safe(e.document)}`;
    if (e.attachment) outputs.push([`${prefix}-00-${safe(e.description)}.pdf`, await attachmentPdf(e.attachment)]);
    const digits = Math.max(2, String(e.receipts.length).length);
    for (const [i, r] of sortedReceipts(e.receipts).entries()) {
      if (r.attachment) outputs.push([`${prefix}-${String(i + 1).padStart(digits, '0')}-${safe(r.document)}-${safe(r.company)}-comprovante.pdf`, await attachmentPdf(r.attachment)]);
      if (r.difference?.attachment) outputs.push([`${prefix}-${String(i + 1).padStart(digits, '0')}-${safe(r.document)}-${safe(r.company)}-diferenca.pdf`, await attachmentPdf(r.difference.attachment)]);
    }
  }
  return outputs;
}
return { sheet, monthlyReport, receiptPdf, attachmentPdf, buildMonth, safe };
});
