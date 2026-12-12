'use strict';
const $ = selector => document.querySelector(selector);
const labels = { donations: 'Donativos', bank: 'Conta bancária/cofre', other: 'Outra' };
const accounts = Object.keys(labels);
const today = new Date();
const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
let month = currentMonth, data, parameters, parameterDraft, draft, editIndex = -1, descriptionEdited = false;
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const inputMoney = cents => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dateBR = date => date.split('-').reverse().join('/');
const id = () => crypto.randomUUID();

function parseMoney(value, field, allowNegative = false) {
  const text = value.trim();
  if (!text) return 0;
  if (!/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(text)) throw new Error(`Valor inválido em ${field}. Use o formato 1.234,56.`);
  const n = Math.round(Number(text.replaceAll('.', '').replace(',', '.')) * 100);
  if (!Number.isSafeInteger(n) || (!allowNegative && n < 0)) throw new Error(`Valor inválido em ${field}.`);
  return n;
}
function calculate() {
  const incoming = Object.fromEntries(accounts.map(a => [a, 0])), outgoing = { ...incoming };
  const categories = { income: Object.create(null), expense: Object.create(null) };
  for (const e of data.entries) {
    if (e.type === 'transfer') { outgoing[e.account] += e.amount; incoming[e.destination] += e.amount; }
    else {
      (e.type === 'income' ? incoming : outgoing)[e.account] += e.amount;
      categories[e.type][e.category] = (categories[e.type][e.category] || 0) + e.amount;
    }
  }
  const closing = Object.fromEntries(accounts.map(a => [a, data.opening[a] + incoming[a] - outgoing[a]]));
  const reserve = data.reserveOpening + data.reserveMovements.reduce((n, m) => n + (m.type === 'increase' ? m.amount : -m.amount), 0) - data.entries.reduce((n, e) => n + (e.reserveUsed || 0), 0);
  return { incoming, outgoing, closing, categories, total: accounts.reduce((n, a) => n + closing[a], 0), reserve };
}
function showClassificationSummary() {
  const s = calculate();
  const opening = accounts.reduce((n, a) => n + data.opening[a], 0);
  const total = group => Object.values(group).reduce((a, b) => a + b, 0);
  const income = total(s.categories.income), expense = total(s.categories.expense);
  const section = (title, items, sum) => `<section class="classification-group"><h3>${title}</h3>${Object.entries(items).sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([name, value]) => `<div class="summary-row"><span>${escapeHtml(name)}</span><strong>${money(value)}</strong></div>`).join('') || '<p class="hint">Nenhuma movimentação.</p>'}<div class="summary-row total"><span>Total</span><strong>${money(sum)}</strong></div></section>`;
  const line = (name, value) => `<div class="summary-row total"><span>${name}</span><strong>${money(value)}</strong></div>`;
  $('#classification-summary').innerHTML = line('Saldo inicial', opening) +
    section('Receitas por classificação', s.categories.income, income) +
    line('Saldo após receitas', opening + income) +
    section('Despesas por classificação', s.categories.expense, expense) +
    line('Saldo final do mês', s.total) +
    section('Despesas futuras de grande valor', { 'Reserva acumulada': s.reserve }, s.reserve) +
    line('Saldo disponível para a comissão', Math.max(0, s.total - s.reserve)) +
    (s.total < s.reserve ? '<p class="hint warning">Conforme o S-44, o saldo disponível é apresentado como zero quando o resultado é negativo.</p>' : '');
  $('#classification-summary-dialog').showModal();
}
$('#open-classification-summary').onclick = showClassificationSummary;
function message(title, text, confirm = false, okText = 'OK') {
  return new Promise(resolve => {
    const dialog = $('#message-dialog');
    $('#message-title').textContent = title;
    $('#message-text').textContent = text;
    $('#message-cancel').hidden = !confirm;
    $('#message-ok').textContent = okText;
    const done = result => { dialog.close(); resolve(result); };
    $('#message-ok').onclick = () => done(true);
    $('#message-cancel').onclick = () => done(false);
    dialog.oncancel = event => { event.preventDefault(); done(false); };
    dialog.showModal();
  });
}
const run = fn => async (...args) => { try { await fn(...args); } catch (error) { await message('Não foi possível concluir', error.message); } };
function render() {
  const s = calculate();
  $('#month').value = month;
  for (const key of ['congregation', 'city', 'state', 'address']) $(`#${key}`).value = parameters[key] || '';
  $('#balances').innerHTML = accounts.map(a => `<div class="balance-card"><h3>${labels[a].toUpperCase()}</h3><div class="value">${money(s.closing[a])}</div></div>`).join('');
  const entries = entryOrdering.sortEntries(data.entries);
  $('#entries').innerHTML = entries.map(e => {
    const difference = e.receipts.length && e.receipts.reduce((n, r) => n + r.amount, 0) !== e.amount;
    const hasAttachments = e.attachment || e.receipts.some(r => r.attachment);
    return `<tr><td>${dateBR(e.date)}<small>${escapeHtml(e.document)}</small></td><td><strong>${escapeHtml(e.description)}</strong><small>${escapeHtml(e.category || 'Transferência entre contas')}${difference ? ' · <span class="warning">Comprovantes divergentes</span>' : ''}</small></td><td>${escapeHtml(labels[e.account])}${e.type === 'transfer' ? ` → ${escapeHtml(labels[e.destination])}` : ''}</td><td><span class="pill">${{ income: 'Entrada', expense: 'Saída', transfer: 'Transferência' }[e.type]}</span></td><td class="right amount-${e.type}"><strong>${money(e.amount)}</strong></td><td><div class="row-actions">${hasAttachments ? `<button data-action="attachments" data-id="${escapeHtml(e.id)}" title="Ver anexos" aria-label="Ver anexos">📎</button>` : ''}<button data-action="edit" data-id="${escapeHtml(e.id)}">Editar</button><button data-action="receipt" data-id="${escapeHtml(e.id)}">Recibo</button><button data-action="delete" data-id="${escapeHtml(e.id)}">Excluir</button></div></td></tr>`;
  }).join('');
  $('#empty').hidden = !!entries.length;
  $('#summary').innerHTML = accounts.map(a => `<div class="summary-row"><span>${labels[a]}<small> · inicial ${money(data.opening[a])} + ${money(s.incoming[a])} − ${money(s.outgoing[a])}</small></span><strong>${money(s.closing[a])}</strong></div>`).join('') + `<div class="summary-row total"><span>Saldo disponível no fim do mês</span><strong>${money(s.total)}</strong></div>`;
  $('#reserve-summary').innerHTML = `<span>Inicial: ${money(data.reserveOpening)}<br>Reserva no fim do mês</span><strong>${money(s.reserve)}</strong>`;
}
function settings() {
  return structuredClone(data);
}
async function save(next) { await window.api.save(month, next); data = next; render(); }
async function load(selected) {
  const result = await window.api.load(selected);
  month = selected; data = result.data;
  if (!data.reserveMovements) {
    data.reserveMovements = data.reserveIncrease ? [{ id: id(), type: 'increase', date: `${month}-01`, description: 'Acréscimo migrado do saldo anterior', amount: data.reserveIncrease }] : [];
    data.reserveIncrease = 0;
  }
  render();
}
function accountOptions() { return accounts.map(a => `<option value="${a}">${labels[a]}</option>`).join(''); }
for (const select of document.querySelectorAll('.account-select')) select.innerHTML = accountOptions();
function toggleType() {
  const type = $('#entry-type').value;
  $('#destination-label').hidden = type !== 'transfer';
  $('#category-label').hidden = type === 'transfer';
  $('#entry-form').elements.category.required = type !== 'transfer';
  $('#reserve-used-label').hidden = type !== 'expense';
  const f = $('#entry-form').elements;
  f.reserveUsed.disabled = type !== 'expense' || !f.useReserve.checked;
  const current = f.category.value;
  const categories = parameters.categories[type] || [];
  f.category.innerHTML = '<option value="">Selecione uma classificação</option>' + categories.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.description)} (${escapeHtml(c.letter)})</option>`).join('');
  if (categories.some(c => c.id === current)) f.category.value = current;
}
function suggestDescription() {
  if (descriptionEdited) return;
  const f = $('#entry-form').elements;
  const category = (parameters.categories[f.type.value] || []).find(c => c.id === f.category.value);
  const name = f.type.value === 'transfer' ? 'Transferência' : category?.description || '';
  f.description.value = name ? `${name}${f.document.value.trim() ? ` (${f.document.value.trim()})` : ''}` : '';
}
function attachmentName(attachment) { return attachment ? attachment.name : 'Nenhum arquivo anexado'; }
function renderDraft() {
  $('#entry-attachment-name').textContent = attachmentName(draft.attachment);
  $('#entry-download').hidden = $('#entry-remove-attachment').hidden = !draft.attachment;
  $('#receipts').innerHTML = draft.receipts.map((r, i) => `<div class="receipt-card" data-receipt="${i}"><div class="section-head"><h3>Comprovante ${i + 1}</h3><button type="button" class="text-button danger" data-receipt-action="delete">Excluir</button></div><div class="grid three"><label>Empresa / beneficiário<input data-field="company" value="${escapeHtml(r.company)}" required></label><label>Documento / NF<input data-field="document" value="${escapeHtml(r.document)}" required></label><label>Data do documento<input type="date" data-field="date" value="${escapeHtml(r.date)}" required></label></div><div class="grid two"><label>Histórico<input data-field="description" value="${escapeHtml(r.description)}" required></label><label>Valor (R$)<input data-field="amount" inputmode="decimal" value="${escapeHtml(r.amountText)}" required></label></div><div class="attachment-row"><div><strong>Arquivo</strong><small>${escapeHtml(attachmentName(r.attachment))}</small></div><div class="actions"><button type="button" class="secondary" data-receipt-action="attach">Anexar</button>${r.attachment ? '<button type="button" class="text-button" data-receipt-action="download">Baixar</button><button type="button" class="text-button" data-receipt-action="remove">Remover</button>' : ''}</div></div></div>`).join('');
  updateDifference();
}
function updateDifference() {
  try {
    const total = draft.receipts.reduce((n, r) => n + parseMoney(r.amountText, 'comprovante'), 0);
    const amount = parseMoney($('#entry-form').elements.amount.value, 'lançamento');
    const difference = amount - total;
    $('#receipt-difference').className = `hint ${draft.receipts.length && difference ? 'warning' : ''}`;
    $('#receipt-difference').textContent = draft.receipts.length ? `Comprovantes: ${money(total)} · Diferença: ${money(difference)}` : 'Nenhum comprovante associado.';
  } catch { $('#receipt-difference').textContent = 'Confira os valores informados.'; }
}
function openEntry(index = -1) {
  editIndex = index;
  const e = index < 0 ? { id: id(), type: 'expense', date: month === currentMonth ? `${month}-${String(today.getDate()).padStart(2, '0')}` : `${month}-01`, amount: 0, account: 'bank', destination: 'other', document: '', category: '', description: '', reserveUsed: 0, receipts: [] } : structuredClone(data.entries[index]);
  draft = { attachment: e.attachment || null, receipts: e.receipts.map(r => ({ ...r, amountText: inputMoney(r.amount) })) };
  const form = $('#entry-form');
  for (const key of ['type', 'date', 'account', 'destination', 'document', 'description']) form.elements[key].value = e[key] || '';
  form.elements.amount.value = e.amount ? inputMoney(e.amount) : '';
  form.elements.reserveUsed.value = e.reserveUsed ? inputMoney(e.reserveUsed) : '';
  form.elements.useReserve.checked = !!e.reserveUsed;
  descriptionEdited = index >= 0;
  $('#entry-title').textContent = index < 0 ? 'Novo lançamento' : 'Editar lançamento';
  toggleType();
  const categories = parameters.categories[e.type] || [];
  let selected = categories.find(c => c.id === e.categoryId) || categories.find(c => c.description === e.category && c.letter === (e.categoryLetter || c.letter));
  if (!selected && e.category) {
    selected = { id: '__legacy__', description: e.category, letter: e.categoryLetter || '' };
    form.elements.category.insertAdjacentHTML('beforeend', `<option value="__legacy__">${escapeHtml(e.category)} (classificação antiga)</option>`);
  }
  form.elements.category.value = selected?.id || '';
  renderDraft(); $('#entry-dialog').showModal();
}
$('#entry-type').addEventListener('change', () => { toggleType(); suggestDescription(); });
$('#entry-form').elements.useReserve.addEventListener('change', event => { $('#entry-form').elements.reserveUsed.disabled = !event.target.checked; });
$('#entry-form').elements.category.addEventListener('change', suggestDescription);
$('#entry-form').elements.document.addEventListener('input', suggestDescription);
$('#entry-form').elements.description.addEventListener('input', () => { descriptionEdited = true; });
$('#entry-form').elements.amount.addEventListener('input', updateDifference);
$('#new-entry').onclick = $('#new-entry-small').onclick = () => openEntry();
$('#add-receipt').onclick = () => { draft.receipts.push({ id: id(), company: '', document: '', date: '', description: '', amountText: '', attachment: null }); renderDraft(); };
$('#receipts').addEventListener('input', event => {
  const card = event.target.closest('[data-receipt]');
  if (!card || !event.target.dataset.field) return;
  const field = event.target.dataset.field;
  draft.receipts[Number(card.dataset.receipt)][field === 'amount' ? 'amountText' : field] = event.target.value;
  updateDifference();
});
$('#receipts').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-receipt-action]');
  if (!button) return;
  const i = Number(button.closest('[data-receipt]').dataset.receipt), r = draft.receipts[i];
  switch (button.dataset.receiptAction) {
    case 'delete': if (await message('Excluir comprovante', 'Excluir este comprovante do lançamento?', true, 'Excluir')) draft.receipts.splice(i, 1); break;
    case 'attach': { const attachment = await window.api.pickAttachment(); if (attachment) r.attachment = attachment; break; }
    case 'download': await window.api.saveAttachment(r.attachment); break;
    case 'remove': if (await message('Remover arquivo', 'Remover o arquivo associado a este comprovante?', true, 'Remover')) r.attachment = null; break;
  }
  renderDraft();
}));
$('#entry-attach').onclick = run(async () => { const attachment = await window.api.pickAttachment(); if (attachment) draft.attachment = attachment; renderDraft(); });
$('#entry-download').onclick = run(async () => window.api.saveAttachment(draft.attachment));
$('#entry-remove-attachment').onclick = run(async () => { if (await message('Remover arquivo', 'Remover o documento do lançamento?', true, 'Remover')) { draft.attachment = null; renderDraft(); } });
$('#entry-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const f = event.currentTarget.elements;
  const receipts = draft.receipts.map(r => ({ id: r.id, company: r.company.trim(), document: r.document.trim(), date: r.date, description: r.description.trim(), amount: parseMoney(r.amountText, 'comprovante'), attachment: r.attachment }));
  const selected = (parameters.categories[f.type.value] || []).find(c => c.id === f.category.value);
  const old = editIndex >= 0 ? data.entries[editIndex] : null;
  const category = f.category.value === '__legacy__' ? { id: old?.categoryId || '', description: old?.category, letter: old?.categoryLetter || '' } : selected;
  const entry = { id: editIndex < 0 ? id() : data.entries[editIndex].id, type: f.type.value, date: f.date.value, amount: parseMoney(f.amount.value, 'lançamento'), account: f.account.value, destination: f.destination.value, document: f.document.value.trim(), category: f.type.value === 'transfer' ? '' : category?.description || '', categoryId: category?.id || '', categoryLetter: category?.letter || '', description: f.description.value.trim(), reserveUsed: f.type.value === 'expense' && f.useReserve.checked ? parseMoney(f.reserveUsed.value, 'baixa da reserva') : 0, attachment: draft.attachment, receipts };
  if (f.type.value === 'expense' && f.useReserve.checked && !entry.reserveUsed) throw new Error('Informe o valor usado da reserva.');
  if (entry.date.slice(0, 7) !== month) throw new Error('A data do lançamento deve pertencer ao mês selecionado.');
  if (entry.type === 'transfer' && entry.account === entry.destination) throw new Error('Origem e destino devem ser diferentes.');
  const sum = receipts.reduce((n, r) => n + r.amount, 0);
  if (receipts.length && sum !== entry.amount && !await message('Valores divergentes', `Lançamento: ${money(entry.amount)}. Comprovantes: ${money(sum)}. Diferença: ${money(entry.amount - sum)}. Deseja salvar mesmo assim? Você poderá gerar um recibo S-24 em seguida.`, true, 'Salvar mesmo assim')) return;
  const next = settings();
  if (editIndex < 0) next.entries.push(entry); else next.entries[editIndex] = entry;
  await save(next);
  $('#entry-dialog').close();
}));
$('#entries').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-action]'); if (!button) return;
  const index = data.entries.findIndex(e => e.id === button.dataset.id); if (index < 0) throw new Error('Lançamento não encontrado.');
  const entry = data.entries[index];
  if (button.dataset.action === 'edit') openEntry(index);
  if (button.dataset.action === 'attachments') showAttachments(entry);
  if (button.dataset.action === 'delete' && await message('Excluir lançamento', 'O lançamento e seus comprovantes serão removidos dos dados deste mês. Continuar?', true, 'Excluir')) {
    const next = settings(); next.entries.splice(index, 1); await save(next);
  }
  if (button.dataset.action === 'receipt') {
    const f = $('#receipt-form').elements;
    f.date.value = entry.date;
    const difference = entry.amount - entry.receipts.reduce((n, r) => n + r.amount, 0);
    f.amount.value = inputMoney(difference > 0 ? difference : entry.amount);
    f.description.value = entry.description;
    $('#receipt-form').dataset.id = entry.id;
    $('#receipt-dialog').showModal();
  }
}));
$('#receipt-form').addEventListener('submit', run(async event => {
  event.preventDefault(); const f = event.currentTarget.elements;
  const entry = data.entries.find(e => e.id === event.currentTarget.dataset.id);
  if (!entry) throw new Error('Lançamento não encontrado.');
  const file = await window.api.receipt(month, { date: f.date.value, amount: parseMoney(f.amount.value, 'recibo'), description: f.description.value.trim(), type: entry.type, document: entry.document });
  $('#receipt-dialog').close();
  if (await message('Recibo gerado', `O recibo foi salvo em:\n${file}\n\nAbra para imprimir e assinar. Depois, anexe a cópia assinada.`, true, 'Abrir PDF')) await window.api.open(file);
}));
function openParameters() {
  parameterDraft = structuredClone(parameters);
  const f = $('#parameters-form').elements;
  for (const key of ['congregation', 'city', 'state', 'address']) f[key].value = parameterDraft[key] || '';
  renderCategories(); $('#parameters-dialog').showModal();
}
function renderCategories() {
  for (const type of ['income', 'expense']) {
    $(`#${type}-categories`).innerHTML = parameterDraft.categories[type].map(c => `<div class="list-row"><span><strong>${escapeHtml(c.description)}</strong><small>Coluna S: ${escapeHtml(c.letter)}</small></span><div class="actions"><button type="button" class="text-button" data-edit-category="${type}" data-id="${escapeHtml(c.id)}">Editar</button><button type="button" class="text-button danger" data-delete-category="${type}" data-id="${escapeHtml(c.id)}">Excluir</button></div></div>`).join('') || '<p class="hint">Nenhuma classificação cadastrada.</p>';
  }
}
function openCategory(type, categoryId = '') {
  const f = $('#category-form').elements;
  const category = parameterDraft.categories[type].find(c => c.id === categoryId);
  $('#category-form').dataset.type = type; $('#category-form').dataset.id = categoryId;
  f.description.value = category?.description || ''; f.letter.value = category?.letter || '';
  $('#category-dialog').showModal();
}
$('#open-parameters').onclick = openParameters;
$('#parameters-form').addEventListener('click', run(async event => {
  const b = event.target.closest('button'); if (!b) return;
  if (b.dataset.addCategory) openCategory(b.dataset.addCategory);
  if (b.dataset.editCategory) openCategory(b.dataset.editCategory, b.dataset.id);
  if (b.dataset.deleteCategory && await message('Excluir classificação', 'A classificação será removida dos parâmetros. Os lançamentos já salvos serão preservados.', true, 'Excluir')) {
    parameterDraft.categories[b.dataset.deleteCategory] = parameterDraft.categories[b.dataset.deleteCategory].filter(c => c.id !== b.dataset.id);
    renderCategories();
  }
}));
$('#category-form').elements.letter.addEventListener('input', event => { event.target.value = event.target.value.toUpperCase(); });
$('#category-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const f = event.currentTarget.elements, type = event.currentTarget.dataset.type, categoryId = event.currentTarget.dataset.id;
  const description = f.description.value.trim(), letter = f.letter.value.toUpperCase();
  if (!description || !/^[A-Z]$/.test(letter)) throw new Error('Informe uma descrição e uma letra de A a Z.');
  if (parameterDraft.categories[type].some(c => c.id !== categoryId && c.description.toLocaleLowerCase('pt-BR') === description.toLocaleLowerCase('pt-BR'))) throw new Error('Já existe uma classificação com essa descrição.');
  const category = { id: categoryId || id(), description, letter };
  const i = parameterDraft.categories[type].findIndex(c => c.id === categoryId);
  if (i < 0) parameterDraft.categories[type].push(category); else parameterDraft.categories[type][i] = category;
  $('#category-dialog').close(); renderCategories();
}));
$('#parameters-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  for (const key of ['congregation', 'city', 'state', 'address']) parameterDraft[key] = event.currentTarget.elements[key].value.trim();
  await window.api.saveParameters(parameterDraft);
  parameters = parameterDraft; $('#parameters-dialog').close(); render();
}));
function openBalances() {
  const f = $('#balances-form').elements;
  for (const a of accounts) f[a].value = inputMoney(data.opening[a]);
  f.reserveOpening.value = inputMoney(data.reserveOpening);
  $('#balances-dialog').showModal();
}
$('#open-balances').onclick = openBalances;
$('#previous').onclick = run(async () => {
  const previous = await window.api.previous(month);
  if (!await message('Resgatar saldos', 'Substituir os valores desta tela pelos saldos finais do mês anterior? Salve para confirmar.', true, 'Resgatar')) return;
  const f = $('#balances-form').elements;
  for (const a of accounts) f[a].value = inputMoney(previous.closing[a]);
  f.reserveOpening.value = inputMoney(previous.reserve);
});
$('#balances-form').addEventListener('submit', run(async event => {
  event.preventDefault(); const f = event.currentTarget.elements, next = settings();
  for (const a of accounts) next.opening[a] = parseMoney(f[a].value, labels[a], true);
  next.reserveOpening = parseMoney(f.reserveOpening.value, 'reserva inicial');
  await save(next); $('#balances-dialog').close();
}));
function showReserve() {
  const manual = data.reserveMovements.map(m => ({ ...m, automatic: false }));
  const automatic = data.entries.filter(e => e.reserveUsed).map(e => ({ id: e.id, date: e.date, description: e.description, amount: e.reserveUsed, type: 'decrease', automatic: true }));
  const rows = [...manual, ...automatic].sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description, 'pt-BR'));
  $('#reserve-list').innerHTML = rows.map(r => `<div class="list-row"><span><strong>${escapeHtml(r.description)}</strong><small>${dateBR(r.date)} · ${r.automatic ? 'Baixa por despesa' : r.type === 'increase' ? 'Acréscimo' : 'Diminuição'} · ${money(r.amount)}</small></span>${r.automatic ? `<button class="text-button" data-reserve-entry="${escapeHtml(r.id)}">Editar lançamento</button>` : `<div class="actions"><button class="text-button" data-reserve-edit="${escapeHtml(r.id)}">Editar</button><button class="text-button danger" data-reserve-delete="${escapeHtml(r.id)}">Excluir</button></div>`}</div>`).join('') || '<p>Nenhuma movimentação neste mês.</p>';
}
$('#open-reserve').onclick = () => { showReserve(); $('#reserve-dialog').showModal(); };
function editReserve(movement) {
  const form = $('#reserve-form'), f = form.elements;
  form.dataset.id = movement?.id || '';
  f.type.value = movement?.type || 'increase'; f.date.value = movement?.date || `${month}-01`;
  f.description.value = movement?.description || ''; f.amount.value = movement ? inputMoney(movement.amount) : '';
  $('#reserve-edit-dialog').showModal();
}
$('#add-reserve').onclick = () => editReserve();
$('#reserve-list').addEventListener('click', run(async event => {
  const b = event.target.closest('button'); if (!b) return;
  if (b.dataset.reserveEntry) {
    const index = data.entries.findIndex(e => e.id === b.dataset.reserveEntry);
    if (index < 0) throw new Error('Lançamento não encontrado.');
    $('#reserve-dialog').close(); openEntry(index);
  }
  if (b.dataset.reserveEdit) editReserve(data.reserveMovements.find(m => m.id === b.dataset.reserveEdit));
  if (b.dataset.reserveDelete && await message('Excluir movimentação', 'Excluir esta movimentação manual da reserva?', true, 'Excluir')) {
    const next = settings(); next.reserveMovements = next.reserveMovements.filter(m => m.id !== b.dataset.reserveDelete);
    await save(next); showReserve();
  }
}));
$('#reserve-form').addEventListener('submit', run(async event => {
  event.preventDefault(); const f = event.currentTarget.elements, movementId = event.currentTarget.dataset.id;
  const movement = { id: movementId || id(), type: f.type.value, date: f.date.value, description: f.description.value.trim(), amount: parseMoney(f.amount.value, 'movimentação da reserva') };
  const next = settings(), i = next.reserveMovements.findIndex(m => m.id === movementId);
  if (i < 0) next.reserveMovements.push(movement); else next.reserveMovements[i] = movement;
  await save(next); $('#reserve-edit-dialog').close(); showReserve();
}));
let displayedAttachments = [];
function showAttachments(entry) {
  displayedAttachments = [];
  if (entry.attachment) displayedAttachments.push({ label: 'Documento do lançamento', attachment: entry.attachment });
  for (const receipt of entry.receipts) if (receipt.attachment) displayedAttachments.push({ label: `${receipt.company} · ${receipt.document}`, attachment: receipt.attachment });
  $('#attachments-list').innerHTML = displayedAttachments.map((item, i) => `<div class="list-row"><span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.attachment.name)}</small></span><div class="actions"><button class="secondary" data-attachment="${i}">Baixar original</button>${/\.(png|jpe?g)$/i.test(item.attachment.name) ? `<button class="secondary" data-attachment-pdf="${i}">Baixar PDF</button>` : ''}</div></div>`).join('');
  $('#attachments-dialog').showModal();
}
$('#attachments-list').addEventListener('click', run(async event => {
  const button = event.target.closest('button'); if (!button) return;
  const asPdf = button.dataset.attachmentPdf !== undefined;
  const i = Number(asPdf ? button.dataset.attachmentPdf : button.dataset.attachment);
  await window.api.saveAttachment(displayedAttachments[i].attachment, asPdf);
}));
function exportChoice() {
  return new Promise(resolve => {
    const dialog = $('#export-choice');
    const done = value => { dialog.close(); resolve(value); };
    $('#export-cancel').onclick = () => done(null);
    $('#export-new').onclick = () => done(false);
    $('#export-replace').onclick = () => done(true);
    dialog.oncancel = event => { event.preventDefault(); done(null); };
    dialog.showModal();
  });
}
$('#month').addEventListener('change', run(async event => {
  const selected = event.target.value;
  if (!selected) { event.target.value = month; return; }
  try {
    await load(selected);
  } catch (error) { event.target.value = month; throw error; }
}));
$('#export').onclick = run(async () => {
  const detailed = await message('Detalhamento do S-26', 'Deseja incluir as notas e os comprovantes em linhas abaixo de cada lançamento? Escolha Cancelar para imprimir somente os lançamentos.', true, 'Incluir detalhes');
  let replace = false;
  if (await window.api.reportsExist(month)) {
    replace = await exportChoice();
    if (replace === null) return;
  }
  const next = { ...settings(), congregation: parameters.congregation, city: parameters.city, state: parameters.state, address: parameters.address };
  const files = await window.api.exportReports(month, next, detailed, replace);
  data = next; render();
  if (await message('PDFs gerados', `${files.length} arquivo(s) gerado(s).\n\n${files[0]}`, true, 'Abrir S-26')) await window.api.open(files[0]);
});
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => $(`#${button.dataset.close}`).close();
window.api.onMenu(action => {
  if (!data || document.querySelector('dialog[open]')) return;
  if (action === 'parameters') openParameters();
  if (action === 'balances') openBalances();
  if (action === 'entry') openEntry();
});
run(async () => {
  const result = await window.api.loadParameters(); parameters = result.data;
  await load(currentMonth);
  if (!result.exists) {
    for (const key of ['congregation', 'city', 'state', 'address']) parameters[key] = data[key] || '';
    await window.api.saveParameters(parameters); render();
  }
})();
