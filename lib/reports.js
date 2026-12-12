const fs = require('node:fs/promises');
const path = require('node:path');
const { PDFDocument, StandardFonts, PDFName, PDFString, PDFHexString, PDFDict, PDFBool } = require('pdf-lib');
const { accounts, summary } = require('./accounting');
const { sortEntries } = require('../renderer/ordering');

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
function wrap(text, font, width, size) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (font.widthOfTextAtSize(word, size) > width) throw new Error(`Texto longo demais para o formulário: "${word}".`);
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > width) { lines.push(line); line = word; } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}
async function loadTemplate(templates, name) {
  try { return await PDFDocument.load(await fs.readFile(path.join(templates, name))); }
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
function setValues(doc, values, numeric) {
  const form = doc.getForm();
  for (const [name, value] of Object.entries(values)) form.getTextField(name).setText(String(value));
  for (const [name, cents] of Object.entries(numeric)) form.getTextField(name).setText(money(cents));
  form.updateFieldAppearances();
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
    const first = wrap(e.description, font, 181, 7);
    first.forEach((text, i) => lines.push({ text, entry: i === 0 ? e : null }));
    if (detailed) for (const r of sortedReceipts(e.receipts)) {
      const description = `${r.company} - ${date(r.date)} - ${r.document} - ${r.description} - R$ ${money(r.amount)}`;
      wrap(description, font, 170, 6.5).forEach(text => lines.push({ text, indent: true }));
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
    header.forEach((value, i) => { values[`900_${i + 1}_Text_C${suffix}`] = value || ''; });
    const totals = Object.fromEntries(accounts.map(a => [a, { income: 0, expense: 0 }]));
    chunk.forEach((line, i) => {
      const n = i + 1;
      values[`900_${n + 58}_Text${suffix}`] = line.indent ? `  ${line.text}` : line.text;
      if (!line.entry) return;
      const e = line.entry;
      values[`900_${n + 6}_Text_C${suffix}`] = e.date.slice(-2);
      values[`900_${n + 110}_Text_C${suffix}`] = e.categoryLetter || '';
      const add = (account, type) => {
        const prefix = 901 + accounts.indexOf(account);
        numeric[`${prefix}_${n + (type === 'expense' ? 53 : 0)}_S26Value${suffix}`] = e.amount;
        totals[account][type] += e.amount;
      };
      if (e.type === 'transfer') {
        add(e.account, 'expense'); add(e.destination, 'income');
      } else add(e.account, e.type);
    });
    accounts.forEach((account, index) => {
      for (const [type, number] of [['income', 53], ['expense', 106]]) {
        const name = `${901 + index}_${number}_S26TotalValue${suffix}`;
        numeric[name] = totals[account][type];
        const inputOffset = type === 'income' ? 0 : 53;
        const names = Array.from({ length: 52 }, (_, i) => `${901 + index}_${i + 1 + inputOffset}_S26Value${suffix}`);
        setCalculation(doc, doc.getForm().getTextField(name), `var names=${JSON.stringify(names)}, total=0; for(var i=0;i<names.length;i++){total+=Number(this.getField(names[i]).value)||0;} event.value=Math.round(total*100)/100;`);
      }
    });
    pageTotals.push(suffix);
  }
  const s = summary(data);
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
  setValues(doc, values, numeric);
  return doc.save();
}
async function monthlyReport(data, month, templates) {
  const doc = await loadTemplate(templates, 'S-44_T.pdf');
  registerWidgets(doc, doc.getPage(0));
  const s = summary(data);
  const values = { '900_1_Text': data.address, '900_2_Text': month.split('-').reverse().join('/') }, numeric = {};
  const total = obj => Object.values(obj).reduce((a, b) => a + b, 0);
  const income = Object.entries(s.categories.income).sort(), expenses = Object.entries(s.categories.expense).sort();
  if (income.length > 8 || expenses.length > 13) throw new Error('O S-44 comporta até 8 classificações de entrada e 13 de despesa. Reduza as classificações para gerar o relatório.');
  income.forEach(([name, value], i) => { values[`900_${4 + 2 * i}_Text`] = name; numeric[`901_${5 + 2 * i}_S44Rec`] = value; });
  expenses.forEach(([name, value], i) => { values[`900_${21 + 2 * i}_Text`] = name; numeric[`901_${22 + 2 * i}_S44Ex`] = value; });
  const opening = accounts.reduce((n, a) => n + data.opening[a], 0);
  Object.assign(numeric, {
    '901_3_S44BOM': opening, '901_20_S44TotalRec': total(s.categories.income),
    '901_47_S44TotalEx': total(s.categories.expense),
    '901_48_S44SurDef': total(s.categories.income) - total(s.categories.expense),
    '901_49_S44EOM': s.total, '901_51_S44Spec': s.reserve,
    '901_54_S44TotalSpec': s.reserve, '901_55_S44TotalFunds': Math.max(0, s.total - s.reserve)
  });
  values['900_50_Text'] = 'Reserva para despesas futuras';
  setCalculation(doc, doc.getForm().getTextField('901_55_S44TotalFunds'), 'event.value=Math.max(0,Number(this.getField("901_49_S44EOM").value)-Number(this.getField("901_54_S44TotalSpec").value));');
  setValues(doc, values, numeric);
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
  draw(page, font, date(receipt.date), 303, 188, 70);
  draw(page, font, 'X', receipt.type === 'income' ? 37 : 165, 175, 10, 8);
  const lines = wrap(receipt.description, font, 345, 8);
  if (lines.length > 3) throw new Error('A descrição do recibo é longa demais para o S-24.');
  lines.forEach((line, i) => draw(page, font, line, 22, 111 - i * 14, 345));
  putMoney(page, font, receipt.amount, 270, 72, 90);
  return doc.save();
}
async function attachmentPdf(attachment) {
  const bytes = Buffer.from(attachment.data, 'base64');
  const ext = path.extname(attachment.name).toLowerCase();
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
async function writeUnique(dir, name, bytes) {
  await fs.mkdir(dir, { recursive: true });
  const ext = path.extname(name), base = name.slice(0, -ext.length);
  for (let i = 0; i < 10000; i++) {
    const file = path.join(dir, `${base}${i ? `-${i}` : ''}${ext}`);
    try { await fs.writeFile(file, bytes, { flag: 'wx' }); return file; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('Não foi possível criar um nome de arquivo disponível.');
}
async function exportMonth(data, month, templates, dir, detailed, replaceReports = false) {
  const outputs = [
    [`01-S-26-${month}.pdf`, await sheet(data, month, templates, detailed)],
    [`02-S-44-${month}.pdf`, await monthlyReport(data, month, templates)]
  ];
  for (const e of sortEntries(data.entries)) {
    const prefix = `03-${e.date.replaceAll('-', '')}-${safe(e.document)}`;
    if (e.attachment) outputs.push([`${prefix}-00-lancamento.pdf`, await attachmentPdf(e.attachment)]);
    for (const [i, r] of sortedReceipts(e.receipts).entries()) {
      if (r.attachment) outputs.push([`${prefix}-${String(i + 1).padStart(2, '0')}-${safe(r.document)}-${safe(r.company)}.pdf`, await attachmentPdf(r.attachment)]);
    }
  }
  const files = [];
  for (const [index, [name, bytes]] of outputs.entries()) {
    if (replaceReports && index < 2) {
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, name);
      const temporary = path.join(dir, `.relatorio-${require('node:crypto').randomUUID()}.tmp`);
      try { await fs.writeFile(temporary, bytes, { flag: 'wx' }); await fs.rename(temporary, file); }
      catch (error) { await fs.rm(temporary, { force: true }); throw error; }
      files.push(file);
    } else files.push(await writeUnique(dir, name, bytes));
  }
  return files;
}
async function createReceipt(receipt, month, templates, dir) {
  return writeUnique(dir, `03-${safe(receipt.date.replaceAll('-', ''))}-${safe(receipt.document)}-recibo-S-24.pdf`, await receiptPdf(receipt, templates));
}
module.exports = { sheet, monthlyReport, receiptPdf, attachmentPdf, exportMonth, createReceipt };
