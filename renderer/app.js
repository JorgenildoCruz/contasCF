'use strict';
const $ = selector => document.querySelector(selector);
const labels = { donations: 'Donativos', bank: 'Conta bancária/cofre', other: 'Outra' };
const accounts = Object.keys(labels);
const today = new Date();
const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
let month = currentMonth, data, parameters, parameterDraft, draft, editIndex = -1, descriptionEdited = false, reserveUsedEdited = false;
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const inputMoney = cents => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dateBR = date => date.split('-').reverse().join('/');
const id = () => crypto.randomUUID();
const optionalMoney = (value, field) => value.trim() ? parseMoney(value, field) : null;
const suggestedMaintenance = (rate, publishers) => rate == null || publishers == null ? null : rate * publishers;
const optionalMoneyLabel = value => value == null ? 'Não informado' : money(value);

function capitalizedHistory(text) {
  const smallWords = new Set(['a', 'ao', 'aos', 'ante', 'até', 'após', 'com', 'contra', 'da', 'das', 'de', 'desde', 'do', 'dos', 'e', 'em', 'entre', 'na', 'nas', 'no', 'nos', 'o', 'os', 'para', 'pela', 'pelas', 'pelo', 'pelos', 'perante', 'por', 'sem', 'sob', 'sobre', 'trás', 'um', 'uma']);
  return text.replace(/[\p{L}\p{M}\p{N}]+/gu, word => {
    if (/\p{N}/u.test(word)) return word;
    const lower = word.toLocaleLowerCase('pt-BR');
    return smallWords.has(lower) ? lower : lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
  });
}
function normalizeTypedHistory(text) {
  return /\p{L}/u.test(text) && text === text.toLocaleUpperCase('pt-BR') ? capitalizedHistory(text) : text;
}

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
  const legacyMovements = (data.reserveMovements || []).reduce((n, m) => n + (!m.reserveId ? (m.type === 'increase' ? m.amount : -m.amount) : 0), 0);
  const legacyUsed = data.entries.reduce((n, e) => n + (e.reserveId ? 0 : (e.reserveUsed || 0)), 0);
  const legacyReserve = data.reserveOpening + legacyMovements - legacyUsed;
  const reserve = legacyReserve + namedReserve;
  return { incoming, outgoing, closing, categories, total: accounts.reduce((n, a) => n + closing[a], 0), reserve, reserveBalances, legacyReserve };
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
    section('Reservas futuras', Object.fromEntries(futureReserves().map(reserve => [reserve.name, s.reserveBalances[reserve.id] || 0])), s.reserve) +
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
function passwordPrompt(title, text, confirm = false) {
  return new Promise(resolve => {
    const dialog = $('#password-dialog'), form = $('#password-form'), fields = form.elements;
    $('#password-title').textContent = title; $('#password-text').textContent = text;
    $('#password-confirm-label').hidden = !confirm; $('#password-error').textContent = '';
    fields.password.value = ''; fields.confirmation.value = '';
    const done = value => { fields.password.value = ''; fields.confirmation.value = ''; dialog.close(); resolve(value); };
    form.onsubmit = event => {
      event.preventDefault();
      if (!fields.password.value || (confirm && fields.password.value.length < 8)) { $('#password-error').textContent = confirm ? 'Use pelo menos 8 caracteres.' : 'Informe a senha.'; return; }
      if (confirm && fields.password.value !== fields.confirmation.value) { $('#password-error').textContent = 'As senhas não coincidem.'; return; }
      done(fields.password.value);
    };
    $('#password-cancel').onclick = () => done(null);
    dialog.oncancel = event => { event.preventDefault(); done(null); };
    dialog.showModal();
  });
}
async function pickUnlockedAttachment() {
  const attachment = await window.api.pickAttachment();
  if (!attachment || !/\.pdf$/i.test(attachment.name)) return attachment;
  const status = await window.api.inspectPdf(attachment);
  if (!status.needsPassword) return status.attachment || attachment;
  for (;;) {
    const password = await passwordPrompt('PDF protegido', `Informe a senha para anexar ${attachment.name} sem proteção.`);
    if (password === null) return null;
    try { return await window.api.unlockPdf(attachment, password); }
    catch (error) {
      const text = error.message.replace(/^Error invoking remote method 'attachment:unlock-pdf':\s*(?:Error:\s*)?/, '');
      if (!/senha correta do PDF/i.test(text)) throw new Error(text);
      await message('Não foi possível desbloquear', text);
    }
  }
}
function entryDocumentStatus(entry) {
  const reasons = [];
  const hasFile = attachment => !!attachment?.data;
  const anyFile = hasFile(entry.attachment) || entry.receipts.some(receipt => hasFile(receipt.attachment) || hasFile(receipt.difference?.attachment));
  if (!anyFile) reasons.push('Nenhum documento anexado');
  if (entry.receipts.some(receipt => !hasFile(receipt.attachment))) reasons.push('Nota ou comprovante sem arquivo anexado');
  if (entry.receipts.some(receipt => receipt.difference && !hasFile(receipt.difference.attachment))) reasons.push('Diferença sem recibo anexado');
  if (entry.receipts.length && receiptMath.total(entry.receipts) !== entry.amount) reasons.push('Soma dos comprovantes diferente do valor do lançamento');
  const complete = reasons.length === 0;
  return { complete, state: complete ? 'complete' : (anyFile || entry.receipts.length ? 'partial' : 'pending'), description: reasons.length ? reasons.join('; ') : 'Documentação completa e valores conferidos' };
}
function entryStatusIcon(entry) {
  const status = entryDocumentStatus(entry);
  const shape = status.complete
    ? '<path d="m7 12 3 3 7-7" />'
    : '<path class="status-flag" d="M7 5c4-3 6 3 11 0v9c-5 3-7-3-11 0z" /><path d="M7 5v15" />';
  return `<span class="entry-status status-${status.state}" role="img" aria-label="${escapeHtml(status.description)}" title="${escapeHtml(status.description)}"><svg viewBox="0 0 24 24" aria-hidden="true">${shape}</svg></span>`;
}
function renderEntryCard(e) {
  const difference = e.receipts.length && receiptMath.total(e.receipts) !== e.amount;
  const hasAttachments = e.attachment || e.receipts.some(r => r.attachment || r.difference?.attachment);
  return `<article class="entry-card entry-card-${escapeHtml(e.type)}" role="listitem">
    <div class="entry-field"><span class="entry-field-label">Data / documento</span><div class="entry-date-status">${entryStatusIcon(e)}<div>${dateBR(e.date)}<small>${escapeHtml(e.document)}</small></div></div></div>
    <div class="entry-field"><span class="entry-field-label">Histórico</span><strong>${escapeHtml(e.description)}</strong><small>${escapeHtml(e.category || 'Transferência entre contas')}${difference ? ' · <span class="warning">Comprovantes divergentes</span>' : ''}</small></div>
    <div class="entry-field"><span class="entry-field-label">Conta</span>${escapeHtml(labels[e.account])}${e.type === 'transfer' ? ` → ${escapeHtml(labels[e.destination])}` : ''}</div>
    <div class="entry-field"><span class="entry-field-label">Tipo</span><span class="pill">${{ income: 'Entrada', expense: 'Saída', transfer: 'Transferência' }[e.type]}</span></div>
    <div class="entry-field entry-amount amount-${escapeHtml(e.type)}"><span class="entry-field-label">Valor</span><strong>${money(e.amount)}</strong></div>
    <div class="row-actions">${hasAttachments ? `<button data-action="attachments" data-id="${escapeHtml(e.id)}" title="Ver anexos" aria-label="Ver anexos">📎</button>` : ''}<button data-action="view" data-id="${escapeHtml(e.id)}">Visualizar</button><button data-action="edit" data-id="${escapeHtml(e.id)}">Editar</button><button data-action="receipt" data-id="${escapeHtml(e.id)}">Recibo</button><button data-action="delete" data-id="${escapeHtml(e.id)}">Excluir</button></div>
  </article>`;
}
function render() {
  const s = calculate();
  $('#month').value = month;
  for (const key of ['congregation', 'city', 'state', 'address']) $(`#${key}`).value = parameters[key] || '';
  $('#balances').innerHTML = accounts.map(a => `<div class="balance-card"><h3>${labels[a].toUpperCase()}</h3><div class="value">${money(s.closing[a])}</div></div>`).join('');
  const entries = entryOrdering.sortEntries(data.entries);
  $('#entries').innerHTML = entries.map(renderEntryCard).join('');
  $('#empty').hidden = !!entries.length;
  $('#summary').innerHTML = accounts.map(a => `<div class="summary-row"><span>${labels[a]}<small> · inicial ${money(data.opening[a])} + ${money(s.incoming[a])} − ${money(s.outgoing[a])}</small></span><strong>${money(s.closing[a])}</strong></div>`).join('') + `<div class="summary-row total"><span>Saldo disponível no fim do mês</span><strong>${money(s.total)}</strong></div>`;
  const namedRows = futureReserves().map(reserve =>
    `<div class="summary-row reserve-future-row"><span>${escapeHtml(reserve.name)}</span><div class="reserve-future-actions"><strong>${money(s.reserveBalances[reserve.id] || 0)}</strong><button type="button" class="secondary" data-reserve-detail="${escapeHtml(reserve.id)}">Detalhes</button></div></div>`).join('');
  $('#reserve-summary').innerHTML = namedRows || '<p class="hint">Nenhuma despesa futura cadastrada.</p>';
  renderMonthDocuments();
}
function settings() {
  return structuredClone(data);
}
async function save(next) { await window.api.save(month, next); data = next; render(); }
async function refreshReportFolder(selected = month) {
  if (!window.api.reportFolderExists) return;
  const exists = await window.api.reportFolderExists(selected);
  if (month === selected) $('#open-report-folder').hidden = !exists;
}
async function load(selected) {
  const result = await window.api.load(selected);
  const hasReportFolder = window.api.reportFolderExists ? await window.api.reportFolderExists(selected) : false;
  month = selected; data = result.data;
  $('#open-report-folder').hidden = !hasReportFolder;
  if (!data.reserveMovements) {
    data.reserveMovements = data.reserveIncrease ? [{ id: id(), type: 'increase', date: `${month}-01`, description: 'Acréscimo migrado do saldo anterior', amount: data.reserveIncrease }] : [];
    data.reserveIncrease = 0;
  }
  render();
}
function accountOptions() { return accounts.map(a => `<option value="${a}">${labels[a]}</option>`).join(''); }
function sortedCategories(categories) {
  return [...categories].sort((a, b) => a.description.localeCompare(b.description, 'pt-BR', { sensitivity: 'base', numeric: true }));
}
function futureReserves() { return parameters?.futureReserves || []; }
function enabledFutureReserves(date = `${month}-${String(today.getDate()).padStart(2, '0')}`) {
  return futureReserves().filter(reserve =>
    reserve.active &&
    (!reserve.startDate || reserve.startDate <= date) &&
    (!reserve.endDate || reserve.endDate >= date));
}
function reserveName(reserveId) {
  return futureReserves().find(reserve => reserve.id === reserveId)?.name || '';
}
function sortedCongregations() {
  return [...(parameters.congregations || [])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true }));
}
function congregationOptions() {
  return '<option value="">Selecione uma congregação</option>' + sortedCongregations().map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
}
function congregationInfo(congregation) {
  if (!congregation) return 'Selecione a congregação para conferir os valores.';
  const suggested = suggestedMaintenance(parameters.maintenancePerPublisher, congregation.publishers);
  return `Titular da conta: ${congregation.accountHolder || 'Não informado'} · Taxa sugerida: ${optionalMoneyLabel(suggested)} · Taxa aprovada: ${optionalMoneyLabel(congregation.maintenance)}`;
}
function suggestedDescription(base, document, congregation) {
  const name = base && congregation ? `${base} - ${congregation.name}` : base;
  return name ? `${name}${document.trim() ? ` (${document.trim()})` : ''}` : '';
}
for (const select of document.querySelectorAll('.account-select')) select.innerHTML = accountOptions();
for (const select of document.querySelectorAll('.weekday-select')) select.innerHTML = '<option value="">Não informado</option>' + [['segunda', 'Segunda-feira'], ['terca', 'Terça-feira'], ['quarta', 'Quarta-feira'], ['quinta', 'Quinta-feira'], ['sexta', 'Sexta-feira'], ['sabado', 'Sábado'], ['domingo', 'Domingo']].map(([value, name]) => `<option value="${value}">${name}</option>`).join('');
function selectedEntryCategory() {
  const f = $('#entry-form').elements;
  return (parameters.categories[f.type.value] || []).find(c => c.id === f.category.value);
}
function updateEntryCongregation() {
  const f = $('#entry-form').elements;
  const category = selectedEntryCategory();
  const enabled = f.type.value === 'income' && !!category?.indicateCongregation;
  const maintenance = f.type.value === 'income' && !!category?.maintenanceFee;
  $('#entry-reference-label').hidden = !maintenance;
  f.referenceMonth.disabled = !maintenance;
  f.referenceMonth.required = maintenance;
  $('#entry-congregation-section').hidden = !enabled;
  f.congregationId.disabled = !enabled;
  const old = editIndex >= 0 ? data.entries[editIndex] : null;
  f.congregationId.required = enabled && !(old && !old.congregationId && old.type === 'income' && (old.categoryId === f.category.value || (!old.categoryId && old.category === selectedEntryCategory()?.description)));
  if (!enabled) { $('#entry-congregation-info').textContent = ''; return; }
  const congregation = (parameters.congregations || []).find(c => c.id === f.congregationId.value);
  $('#entry-congregation-info').textContent = congregationInfo(congregation);
}
function toggleType() {
  const type = $('#entry-type').value;
  $('#destination-label').hidden = type !== 'transfer';
  $('#category-label').hidden = type === 'transfer';
  $('#entry-form').elements.category.required = type !== 'transfer';
  $('#reserve-used-label').hidden = type !== 'expense';
  const f = $('#entry-form').elements;
  const reserveEnabled = type === 'expense' && f.useReserve.checked;
  $('#reserve-used-fields').hidden = !reserveEnabled;
  f.reserveUsed.disabled = !reserveEnabled;
  f.reserveId.disabled = !reserveEnabled;
  const enabled = enabledFutureReserves(f.date.value || `${month}-01`);
  f.reserveId.innerHTML = '<option value="">Selecione uma reserva</option>' + enabled.map(reserve => `<option value="${escapeHtml(reserve.id)}">${escapeHtml(reserve.name)}</option>`).join('');
  const old = editIndex >= 0 ? data.entries[editIndex] : null;
  if (old?.reserveId && !enabled.some(reserve => reserve.id === old.reserveId)) {
    f.reserveId.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(old.reserveId)}">${escapeHtml(reserveName(old.reserveId) || 'Reserva removida')} (fora do período atual)</option>`);
  }
  const current = f.category.value;
  const categories = sortedCategories(parameters.categories[type] || []);
  f.category.innerHTML = '<option value="">Selecione uma classificação</option>' + categories.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.description)} (${escapeHtml(c.letter)})</option>`).join('');
  if (categories.some(c => c.id === current)) f.category.value = current;
  updateEntryCongregation();
}
function syncReserveUsedWithAmount() {
  const f = $('#entry-form').elements;
  if (!f.useReserve.checked || f.type.value !== 'expense') return;
  if (reserveUsedEdited) return;
  try {
    const amount = parseMoney(f.amount.value, 'lançamento');
    if (amount > 0) f.reserveUsed.value = inputMoney(amount);
  } catch {
    f.reserveUsed.value = '';
  }
}
function suggestDescription() {
  if (descriptionEdited) return;
  const f = $('#entry-form').elements;
  const category = (parameters.categories[f.type.value] || []).find(c => c.id === f.category.value);
  const congregation = category?.indicateCongregation && f.type.value === 'income' ? (parameters.congregations || []).find(c => c.id === f.congregationId.value) : null;
  const base = f.type.value === 'transfer' ? 'Transferência' : category?.description || '';
  f.description.value = suggestedDescription(base, f.document.value, congregation);
}
function attachmentName(attachment) { return attachment ? attachment.name : 'Nenhum arquivo anexado'; }
function renderDraft() {
  $('#entry-attachment-name').textContent = attachmentName(draft.attachment);
  $('#entry-preview').hidden = $('#entry-download').hidden = $('#entry-remove-attachment').hidden = !draft.attachment;
  const isExpense = $('#entry-form').elements.type.value === 'expense';
  $('#receipts').innerHTML = draft.receipts.map((r, i) => `<div class="receipt-card" data-receipt="${i}"><div class="section-head"><h3>Comprovante ${i + 1}</h3><button type="button" class="text-button danger" data-receipt-action="delete">Excluir</button></div><div class="grid three"><label>Empresa / beneficiário<input data-field="company" value="${escapeHtml(r.company)}" required></label><label>Documento / NF<input data-field="document" value="${escapeHtml(r.document)}" required></label><label>Data do documento<input type="date" data-field="date" value="${escapeHtml(r.date)}" required></label></div><div class="grid two"><label>Histórico<input data-field="description" value="${escapeHtml(r.description)}" required></label><label>Valor (R$)<input data-field="amount" inputmode="decimal" value="${escapeHtml(r.amountText)}" required></label></div><div class="attachment-row"><div><strong>Arquivo</strong><small>${escapeHtml(attachmentName(r.attachment))}</small></div><div class="actions"><button type="button" class="secondary" data-receipt-action="attach">Anexar</button>${r.attachment ? '<button type="button" class="text-button" data-receipt-action="preview">Visualizar</button><button type="button" class="text-button" data-receipt-action="download">Baixar</button><button type="button" class="text-button" data-receipt-action="remove">Remover</button>' : isExpense ? '<button type="button" class="secondary" data-receipt-action="issue">Gerar recibo S-24</button>' : ''}</div></div>${isExpense || r.hasDifference ? `<div><label class="check"><input type="checkbox" data-receipt-difference ${r.hasDifference ? 'checked' : ''}> Existe diferença no pagamento</label>${r.hasDifference ? `<div class="actions"><button type="button" class="secondary" data-receipt-action="difference">Informar diferença</button>${r.difference ? `<span>${escapeHtml(r.difference.description)} · ${escapeHtml(money(r.difference.amount))}</span><button type="button" class="secondary" data-receipt-action="issue-difference">Gerar recibo da diferença</button>` : '<span>Informe o histórico e o valor da diferença.</span>'}</div>${r.difference ? `<div class="attachment-row"><div><strong>Recibo da diferença</strong><small>${escapeHtml(attachmentName(r.difference.attachment))}</small></div><div class="actions"><button type="button" class="secondary" data-receipt-action="attach-difference">Anexar</button>${r.difference.attachment ? '<button type="button" class="text-button" data-receipt-action="preview-difference">Visualizar</button><button type="button" class="text-button" data-receipt-action="download-difference">Baixar</button><button type="button" class="text-button" data-receipt-action="remove-difference">Remover</button>' : ''}</div></div>` : ''}` : ''}</div>` : ''}</div>`).join('');
  updateDifference();
}
function updateDifference() {
  try {
    const total = receiptMath.total(draft.receipts.map(r => ({ amount: parseMoney(r.amountText, 'comprovante'), difference: r.hasDifference ? r.difference : null })));
    const amount = parseMoney($('#entry-form').elements.amount.value, 'lançamento');
    const difference = amount - total;
    $('#receipt-difference').className = `hint ${draft.receipts.length && difference ? 'warning' : ''}`;
    $('#receipt-difference').textContent = draft.receipts.length ? `Comprovantes com ajustes: ${money(total)} · Diferença restante: ${money(difference)}` : 'Nenhum comprovante associado.';
  } catch { $('#receipt-difference').textContent = 'Confira os valores informados.'; }
}
function openEntry(index = -1) {
  editIndex = index;
  const e = index < 0 ? { id: id(), type: 'expense', date: month === currentMonth ? `${month}-${String(today.getDate()).padStart(2, '0')}` : `${month}-01`, amount: 0, account: 'bank', destination: 'other', document: '', category: '', description: '', reserveUsed: 0, receipts: [] } : structuredClone(data.entries[index]);
  draft = { attachment: e.attachment || null, receipts: e.receipts.map(r => ({ ...r, hasDifference: !!r.difference, amountText: inputMoney(r.amount) })) };
  const form = $('#entry-form');
  for (const key of ['type', 'date', 'account', 'destination', 'document', 'description']) form.elements[key].value = e[key] || '';
  form.elements.referenceMonth.value = e.referenceMonth || e.date.slice(0, 7) || month;
  form.elements.amount.value = e.amount ? inputMoney(e.amount) : '';
  form.elements.reserveUsed.value = e.reserveUsed ? inputMoney(e.reserveUsed) : '';
  form.elements.useReserve.checked = !!e.reserveUsed;
  reserveUsedEdited = !!e.reserveUsed;
  const congregations = sortedCongregations();
  form.elements.congregationId.innerHTML = congregationOptions();
  if (e.congregationId && !congregations.some(c => c.id === e.congregationId)) form.elements.congregationId.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(e.congregationId)}">${escapeHtml(e.congregationName || 'Congregação removida')} (cadastro removido)</option>`);
  form.elements.congregationId.value = e.congregationId || '';
  descriptionEdited = index >= 0;
  $('#entry-title').textContent = index < 0 ? 'Novo lançamento' : 'Editar lançamento';
  toggleType();
  if (e.reserveId) form.elements.reserveId.value = e.reserveId;
  const categories = parameters.categories[e.type] || [];
  let selected = categories.find(c => c.id === e.categoryId) || categories.find(c => c.description === e.category && c.letter === (e.categoryLetter || c.letter));
  if (!selected && e.category) {
    selected = { id: '__legacy__', description: e.category, letter: e.categoryLetter || '' };
    form.elements.category.insertAdjacentHTML('beforeend', `<option value="__legacy__">${escapeHtml(e.category)} (classificação antiga)</option>`);
  }
  form.elements.category.value = selected?.id || '';
  updateEntryCongregation();
  renderDraft(); $('#entry-dialog').showModal();
}
$('#entry-type').addEventListener('change', () => { descriptionEdited = false; toggleType(); suggestDescription(); renderDraft(); });
$('#entry-form').elements.useReserve.addEventListener('change', event => { toggleType(); if (event.target.checked) syncReserveUsedWithAmount(); });
$('#entry-form').elements.date.addEventListener('change', () => { if ($('#entry-form').elements.type.value === 'expense') toggleType(); });
$('#entry-form').elements.category.addEventListener('change', () => { descriptionEdited = false; updateEntryCongregation(); suggestDescription(); });
$('#entry-form').elements.congregationId.addEventListener('change', () => { descriptionEdited = false; updateEntryCongregation(); suggestDescription(); });
$('#entry-form').elements.document.addEventListener('input', suggestDescription);
$('#entry-form').elements.description.addEventListener('input', () => { descriptionEdited = true; });
$('#entry-form').elements.amount.addEventListener('input', () => { updateDifference(); syncReserveUsedWithAmount(); });
$('#entry-form').elements.reserveUsed.addEventListener('input', () => { reserveUsedEdited = true; });
$('#new-entry').onclick = $('#new-entry-small').onclick = () => openEntry();
$('#add-receipt').onclick = () => { draft.receipts.push({ id: id(), company: '', document: '', date: '', description: '', amountText: '', attachment: null }); renderDraft(); };
$('#receipts').addEventListener('input', event => {
  const card = event.target.closest('[data-receipt]');
  if (!card || !event.target.dataset.field) return;
  const field = event.target.dataset.field;
  draft.receipts[Number(card.dataset.receipt)][field === 'amount' ? 'amountText' : field] = event.target.value;
  updateDifference();
});
$('#receipts').addEventListener('change', run(async event => {
  if (!event.target.hasAttribute('data-receipt-difference')) return;
  const r = draft.receipts[Number(event.target.closest('[data-receipt]').dataset.receipt)];
  if (!event.target.checked && r.difference && !await message('Remover diferença', 'Remover o histórico, o valor e o anexo da diferença?', true, 'Remover')) {
    event.target.checked = true;
    return;
  }
  r.hasDifference = event.target.checked;
  if (!r.hasDifference) r.difference = null;
  renderDraft();
}));
$('#receipts').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-receipt-action]');
  if (!button) return;
  const i = Number(button.closest('[data-receipt]').dataset.receipt), r = draft.receipts[i];
  switch (button.dataset.receiptAction) {
    case 'delete': if (await message('Excluir comprovante', 'Excluir este comprovante do lançamento?', true, 'Excluir')) draft.receipts.splice(i, 1); break;
    case 'attach': { const current = draft, attachment = await pickUnlockedAttachment(); if (attachment && current === draft && $('#entry-dialog').open && current.receipts.includes(r)) r.attachment = attachment; break; }
    case 'download': await window.api.saveAttachment(r.attachment); break;
    case 'preview': showAttachmentPreview(r.attachment); return;
    case 'remove': if (await message('Remover arquivo', 'Remover o arquivo associado a este comprovante?', true, 'Remover')) r.attachment = null; break;
    case 'difference': {
      const form = $('#difference-form');
      differenceTarget = r;
      form.elements.description.value = r.difference?.description || '';
      form.elements.amount.value = r.difference ? inputMoney(r.difference.amount) : '';
      $('#difference-dialog').showModal();
      return;
    }
    case 'issue':
      if (r.attachment) throw new Error('Este comprovante já possui arquivo anexado.');
      openReceipt({ date: r.date, amount: parseMoney(r.amountText, 'comprovante'), description: r.description, type: 'expense', document: r.document }, true);
      return;
    case 'issue-difference':
      if (!r.difference) throw new Error('Informe a diferença antes de gerar o recibo.');
      openReceipt({ date: r.date, amount: Math.abs(r.difference.amount), description: `${r.difference.amount < 0 ? 'Redução' : 'Acréscimo'} - ${r.difference.description}`, type: 'expense', document: r.document }, true);
      return;
    case 'attach-difference': { const current = draft, difference = r.difference, attachment = await pickUnlockedAttachment(); if (attachment && current === draft && $('#entry-dialog').open && current.receipts.includes(r) && r.difference === difference) difference.attachment = attachment; break; }
    case 'preview-difference': showAttachmentPreview(r.difference.attachment); return;
    case 'download-difference': await window.api.saveAttachment(r.difference.attachment); break;
    case 'remove-difference': if (await message('Remover arquivo', 'Remover o recibo anexado à diferença?', true, 'Remover')) r.difference.attachment = null; break;
  }
  renderDraft();
}));
let differenceTarget;
$('#difference-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const form = event.currentTarget, r = differenceTarget;
  if (!r || !draft.receipts.includes(r) || !r.hasDifference) throw new Error('Comprovante não encontrado.');
  const description = form.elements.description.value.trim(), amount = parseMoney(form.elements.amount.value, 'diferença', true);
  if (!description || !amount) throw new Error('Informe o histórico e um valor diferente de zero para a diferença.');
  const receiptAmount = parseMoney(r.amountText, 'comprovante');
  if (!receiptAmount) throw new Error('Informe um valor positivo para o comprovante.');
  const adjusted = receiptAmount + amount;
  if (!Number.isSafeInteger(adjusted) || adjusted < 0) throw new Error('A diferença não pode resultar em valor pago negativo ou fora do limite permitido.');
  const changed = r.difference && (r.difference.description !== description || r.difference.amount !== amount);
  if (changed && r.difference.attachment && !await message('Alterar diferença', 'A alteração removerá o recibo assinado anexado à diferença. Deseja continuar?', true, 'Alterar')) return;
  r.difference = { ...r.difference, description, amount, ...(changed && r.difference.attachment ? { attachment: null } : {}) };
  $('#difference-dialog').close();
  renderDraft();
}));
$('#entry-attach').onclick = run(async () => { const current = draft, attachment = await pickUnlockedAttachment(); if (attachment && current === draft && $('#entry-dialog').open) draft.attachment = attachment; if (current === draft && $('#entry-dialog').open) renderDraft(); });
$('#entry-download').onclick = run(async () => window.api.saveAttachment(draft.attachment));
$('#entry-preview').onclick = run(async () => showAttachmentPreview(draft.attachment));
$('#entry-remove-attachment').onclick = run(async () => { if (await message('Remover arquivo', 'Remover o documento do lançamento?', true, 'Remover')) { draft.attachment = null; renderDraft(); } });
$('#entry-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const f = event.currentTarget.elements;
  const receipts = draft.receipts.map(r => {
    if (r.hasDifference && !r.difference) throw new Error('Informe o histórico e o valor da diferença do comprovante.');
    if (r.hasDifference && f.type.value !== 'expense') throw new Error('Remova a diferença dos comprovantes antes de alterar o tipo do lançamento.');
    return { id: r.id, company: r.company.trim(), document: r.document.trim(), date: r.date, description: r.description.trim(), amount: parseMoney(r.amountText, 'comprovante'), attachment: r.attachment, ...(r.hasDifference ? { difference: r.difference } : {}) };
  });
  const selected = (parameters.categories[f.type.value] || []).find(c => c.id === f.category.value);
  const old = editIndex >= 0 ? data.entries[editIndex] : null;
  const category = f.category.value === '__legacy__' ? { id: old?.categoryId || '', description: old?.category, letter: old?.categoryLetter || '' } : selected;
  const entry = { id: editIndex < 0 ? id() : data.entries[editIndex].id, type: f.type.value, date: f.date.value, amount: parseMoney(f.amount.value, 'lançamento'), account: f.account.value, destination: f.destination.value, document: f.document.value.trim(), category: f.type.value === 'transfer' ? '' : category?.description || '', categoryId: category?.id || '', categoryLetter: category?.letter || '', description: normalizeTypedHistory(f.description.value.trim()), reserveUsed: f.type.value === 'expense' && f.useReserve.checked ? parseMoney(f.reserveUsed.value, 'baixa da reserva') : 0, ...(f.type.value === 'expense' && f.useReserve.checked ? { reserveId: f.reserveId.value } : {}), attachment: draft.attachment, receipts };
  if (entry.type === 'income' && category?.maintenanceFee) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f.referenceMonth.value)) throw new Error('Informe o mês de referência da manutenção.');
    entry.referenceMonth = f.referenceMonth.value;
    entry.maintenanceFee = true;
  } else if (old?.maintenanceFee && category?.id === old.categoryId && entry.type === 'income') {
    entry.maintenanceFee = true;
    if (old.referenceMonth) entry.referenceMonth = old.referenceMonth;
  }
  if (entry.type === 'income' && category?.indicateCongregation) {
    const congregation = (parameters.congregations || []).find(c => c.id === f.congregationId.value);
    const unchangedLegacy = old && !old.congregationId && !f.congregationId.value && old.type === 'income' && (old.categoryId === category.id || (!old.categoryId && old.category === category.description));
    if (!congregation && !(old?.congregationId && old.congregationId === f.congregationId.value) && !unchangedLegacy) throw new Error('Selecione uma congregação cadastrada.');
    if (congregation || old?.congregationId) {
      entry.congregationId = congregation?.id || old.congregationId;
      entry.congregationName = congregation?.name || old.congregationName;
    }
  } else if (old?.congregationId && entry.type === 'income' && category?.id === old.categoryId) {
    entry.congregationId = old.congregationId;
    entry.congregationName = old.congregationName;
  }
  if (f.type.value === 'expense' && f.useReserve.checked && !entry.reserveUsed) throw new Error('Informe o valor usado da reserva.');
  if (f.type.value === 'expense' && f.useReserve.checked && !entry.reserveId) throw new Error('Selecione uma reserva futura.');
  if (f.type.value === 'expense' && f.useReserve.checked && editIndex < 0 && !enabledFutureReserves(entry.date).some(reserve => reserve.id === entry.reserveId)) throw new Error('Selecione uma reserva futura ativa e habilitada no período da despesa.');
  if (entry.date.slice(0, 7) !== month) throw new Error('A data do lançamento deve pertencer ao mês selecionado.');
  if (entry.type === 'transfer' && entry.account === entry.destination) throw new Error('Origem e destino devem ser diferentes.');
  const sum = receiptMath.total(receipts);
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
  if (button.dataset.action === 'view') showEntryView(entry);
  if (button.dataset.action === 'edit') openEntry(index);
  if (button.dataset.action === 'attachments') showAttachments(entry);
  if (button.dataset.action === 'delete' && await message('Excluir lançamento', 'O lançamento e seus comprovantes serão removidos dos dados deste mês. Continuar?', true, 'Excluir')) {
    const next = settings(); next.entries.splice(index, 1); await save(next);
  }
  if (button.dataset.action === 'receipt') {
    const difference = entry.amount - receiptMath.total(entry.receipts);
    openReceipt({ date: entry.date, amount: difference > 0 ? difference : entry.amount, description: entry.description, type: entry.type, document: entry.document }, false);
  }
}));
let receiptContext;
function openReceipt(receipt, fixed) {
  if (!receipt.date || !receipt.description?.trim() || !receipt.document?.trim() || !Number.isSafeInteger(receipt.amount) || receipt.amount <= 0)
    throw new Error('Informe data, documento, histórico e valor positivo no comprovante antes de gerar o recibo.');
  receiptContext = { ...receipt };
  const f = $('#receipt-form').elements;
  f.date.value = receipt.date; f.amount.value = inputMoney(receipt.amount); f.description.value = receipt.description;
  f.amount.readOnly = fixed;
  f.description.readOnly = fixed;
  $('#receipt-dialog').showModal();
}
$('#receipt-form').addEventListener('submit', run(async event => {
  event.preventDefault(); const f = event.currentTarget.elements;
  if (!receiptContext) throw new Error('Dados do recibo não encontrados.');
  const file = await window.api.receipt(month, { date: f.date.value, amount: parseMoney(f.amount.value, 'recibo'), description: f.description.value.trim(), type: receiptContext.type, document: receiptContext.document });
  await refreshReportFolder();
  $('#receipt-dialog').close();
  if (await message('Recibo gerado', `O recibo foi salvo em:\n${file}\n\nAbra para imprimir e assinar. Depois, anexe a cópia assinada.`, true, 'Abrir PDF')) await window.api.open(file);
}));
let parametersOpenToken = 0;
async function openParameters() {
  const token = ++parametersOpenToken;
  parameterDraft = structuredClone(parameters);
  const f = $('#parameters-form').elements;
  for (const key of ['congregation', 'city', 'state', 'address']) f[key].value = parameterDraft[key] || '';
  f.statementPassword.value = '';
  if (parameterDraft.statementPassword) {
    const password = await window.api.decryptPassword(parameterDraft.statementPassword);
    if (token !== parametersOpenToken) return;
    f.statementPassword.value = password;
  }
  parameterDraft.congregations ||= [];
  parameterDraft.documentCategories ||= [];
  parameterDraft.futureReserves ||= [];
  f.maintenancePerPublisher.value = parameterDraft.maintenancePerPublisher == null ? '' : inputMoney(parameterDraft.maintenancePerPublisher);
  renderCategories(); renderCongregations(); renderDocumentCategories(); renderFutureReserves(); $('#parameters-dialog').showModal();
}
$('#parameters-dialog').addEventListener('close', () => { parametersOpenToken++; $('#parameters-form').elements.statementPassword.value = ''; });
function renderCategories() {
  for (const type of ['income', 'expense']) {
    const categories = sortedCategories(parameterDraft.categories[type]);
    $(`#${type}-categories`).innerHTML = categories.map(c => `<div class="list-row"><span><strong>${escapeHtml(c.description)}</strong><small>Sigla: ${escapeHtml(c.letter)}${type === 'expense' && c.fixedExpense ? ' · Despesa fixa' : ''}</small></span><div class="actions"><button type="button" class="text-button" data-edit-category="${type}" data-id="${escapeHtml(c.id)}">Editar</button><button type="button" class="text-button danger" data-delete-category="${type}" data-id="${escapeHtml(c.id)}">Excluir</button></div></div>`).join('') || '<p class="hint">Nenhuma classificação cadastrada.</p>';
  }
}
function renderFutureReserves() {
  $('#future-reserves').innerHTML = [...(parameterDraft.futureReserves || [])]
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map(reserve => {
      const period = reserve.startDate || reserve.endDate
        ? ` · ${reserve.startDate ? dateBR(reserve.startDate) : 'Sem início'} até ${reserve.endDate ? dateBR(reserve.endDate) : 'Sem fim'}`
        : ' · Sem limite de período';
      return `<div class="list-row"><span><strong>${escapeHtml(reserve.name)}</strong><small>${reserve.active ? 'Ativa' : 'Inativa'}${period}</small></span><div class="actions"><button type="button" class="text-button" data-edit-future-reserve="${escapeHtml(reserve.id)}">Editar</button><button type="button" class="text-button danger" data-delete-future-reserve="${escapeHtml(reserve.id)}">Excluir</button></div></div>`;
    }).join('') || '<p class="hint">Nenhuma reserva futura cadastrada.</p>';
}
  function renderCongregations() {
    const list = [...parameterDraft.congregations].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true }));
    $('#congregations').innerHTML = list.map(c => `<div class="list-row"><span><strong>${escapeHtml(c.name)}</strong><small>${c.number ? `Número: ${escapeHtml(c.number)}` : 'Número não informado'}</small></span><div class="actions"><button type="button" class="text-button" data-edit-congregation="${escapeHtml(c.id)}">Editar</button><button type="button" class="text-button danger" data-delete-congregation="${escapeHtml(c.id)}">Excluir</button></div></div>`).join('') || '<p class="hint">Nenhuma congregação cadastrada.</p>';
  }
  function updateSuggestedCongregation() {
    const f = $('#congregation-form').elements;
    try {
      const rate = optionalMoney($('#parameters-form').elements.maintenancePerPublisher.value, 'taxa por publicador');
      const raw = f.publishers.value.trim();
      const publishers = raw && /^\d+$/.test(raw) ? Number(raw) : null;
      const result = suggestedMaintenance(rate, publishers);
      if (result != null && !Number.isSafeInteger(result)) throw new Error('Valor sugerido excede o limite.');
      f.suggested.value = result == null ? 'Não informado' : inputMoney(result);
    } catch (error) { f.suggested.value = error.message; }
  }
  function openCongregation(congregationId = '') {
    const c = parameterDraft.congregations.find(item => item.id === congregationId);
    const form = $('#congregation-form'), f = form.elements;
    form.dataset.id = congregationId;
    f.number.value = c?.number || ''; f.name.value = c?.name || '';
    f.midweekDay.value = c?.midweek.day || ''; f.midweekTime.value = c?.midweek.time || '';
    f.weekendDay.value = c?.weekend.day || ''; f.weekendTime.value = c?.weekend.time || '';
    f.publishers.value = c?.publishers == null ? '' : String(c.publishers);
    f.accountHolder.value = c?.accountHolder || '';
    f.maintenance.value = c?.maintenance == null ? '' : inputMoney(c.maintenance);
    updateSuggestedCongregation();
    $('#congregation-dialog').showModal();
  }
  $('#add-congregation').onclick = () => openCongregation();
  $('#congregation-form').elements.publishers.addEventListener('input', updateSuggestedCongregation);
  $('#congregation-form').addEventListener('submit', run(async event => {
    event.preventDefault();
    const f = event.currentTarget.elements, congregationId = event.currentTarget.dataset.id;
    const name = f.name.value.trim(), raw = f.publishers.value.trim();
    if (!name) throw new Error('Informe o nome da congregação.');
    if (raw && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)))) throw new Error('Informe uma quantidade inteira válida de publicadores.');
    const congregation = {
      id: congregationId || id(), number: f.number.value.trim(), name,
      midweek: { day: f.midweekDay.value, time: f.midweekTime.value },
      weekend: { day: f.weekendDay.value, time: f.weekendTime.value },
      publishers: raw ? Number(raw) : null, accountHolder: f.accountHolder.value.trim(),
      maintenance: optionalMoney(f.maintenance.value, 'taxa de manutenção')
    };
    const rate = optionalMoney($('#parameters-form').elements.maintenancePerPublisher.value, 'taxa por publicador');
    if (rate != null && congregation.publishers != null && !Number.isSafeInteger(rate * congregation.publishers)) throw new Error('A taxa sugerida excede o limite permitido.');
    const i = parameterDraft.congregations.findIndex(item => item.id === congregationId);
    if (i < 0) parameterDraft.congregations.push(congregation); else parameterDraft.congregations[i] = congregation;
    renderCongregations(); $('#congregation-dialog').close();
  }));
function openCategory(type, categoryId = '') {
  const f = $('#category-form').elements;
  const category = parameterDraft.categories[type].find(c => c.id === categoryId);
  $('#category-form').dataset.type = type; $('#category-form').dataset.id = categoryId;
  f.description.value = category?.description || ''; f.letter.value = category?.letter || '';
  f.indicateCongregation.checked = !!category?.indicateCongregation;
  f.maintenanceFee.checked = !!category?.maintenanceFee;
  f.fixedExpense.checked = !!category?.fixedExpense;
  $('#category-congregation-label').hidden = type !== 'income';
  $('#category-maintenance-label').hidden = type !== 'income';
  $('#category-fixed-label').hidden = type !== 'expense';
  $('#category-dialog').showModal();
}
let savingCategories = false;
async function persistCategories(categories) {
  if (savingCategories) throw new Error('Aguarde a gravação da classificação.');
  savingCategories = true;
  const buttons = [...$('#category-form').querySelectorAll('button'), ...$('#parameters-form').querySelectorAll('button')];
  for (const button of buttons) button.disabled = true;
  try {
    const next = { ...structuredClone(parameters), categories: structuredClone(categories) };
    await window.api.saveParameters(next);
    parameters = next;
    parameterDraft.categories = structuredClone(next.categories);
    renderCategories();
    render();
  } finally {
    savingCategories = false;
    for (const button of buttons) button.disabled = false;
  }
}
$('#open-parameters').onclick = run(openParameters);
$('#parameters-form').addEventListener('click', run(async event => {
  const b = event.target.closest('button'); if (!b) return;
  if (b.dataset.addCategory) openCategory(b.dataset.addCategory);
  if (b.dataset.editCategory) openCategory(b.dataset.editCategory, b.dataset.id);
  if (b.dataset.deleteCategory && await message('Excluir classificação', 'A classificação será removida dos parâmetros. Os lançamentos já salvos serão preservados.', true, 'Excluir')) {
    const categories = structuredClone(parameterDraft.categories);
    categories[b.dataset.deleteCategory] = categories[b.dataset.deleteCategory].filter(c => c.id !== b.dataset.id);
    await persistCategories(categories);
  }
  if (b.dataset.editCongregation) openCongregation(b.dataset.editCongregation);
  if (b.dataset.deleteCongregation && await message('Excluir congregação', 'A congregação será removida ao salvar os parâmetros. Os lançamentos já salvos serão preservados.', true, 'Excluir')) {
    parameterDraft.congregations = parameterDraft.congregations.filter(c => c.id !== b.dataset.deleteCongregation);
    renderCongregations();
  }
}));
$('#category-form').elements.letter.addEventListener('input', event => { event.target.value = event.target.value.toUpperCase(); });
$('#add-future-reserve').onclick = () => openFutureReserve();
function openFutureReserve(reserveId = '') {
  const reserve = (parameterDraft.futureReserves || []).find(item => item.id === reserveId);
  const form = $('#future-reserve-form');
  form.dataset.id = reserveId;
  form.elements.name.value = reserve?.name || '';
  form.elements.active.checked = reserve ? reserve.active : true;
  form.elements.startDate.value = reserve?.startDate || '';
  form.elements.endDate.value = reserve?.endDate || '';
  $('#future-reserve-dialog').showModal();
}
$('#future-reserves').addEventListener('click', run(async event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.editFutureReserve) openFutureReserve(button.dataset.editFutureReserve);
  if (button.dataset.deleteFutureReserve && await message('Excluir reserva futura', 'A reserva será removida dos parâmetros. Movimentações e lançamentos já registrados serão preservados.', true, 'Excluir')) {
    parameterDraft.futureReserves = parameterDraft.futureReserves.filter(reserve => reserve.id !== button.dataset.deleteFutureReserve);
    renderFutureReserves();
  }
}));
$('#future-reserve-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const form = event.currentTarget, reserveId = form.dataset.id;
  const name = form.elements.name.value.trim();
  const startDate = form.elements.startDate.value, endDate = form.elements.endDate.value;
  if (!name) throw new Error('Informe o nome da reserva futura.');
  if (startDate && endDate && endDate < startDate) throw new Error('O fim da utilização não pode ser anterior ao início.');
  if ((parameterDraft.futureReserves || []).some(reserve => reserve.id !== reserveId && reserve.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) throw new Error('Já existe uma reserva com esse nome.');
  const reserve = { id: reserveId || id(), name, active: form.elements.active.checked, startDate, endDate };
  const reserves = parameterDraft.futureReserves ||= [];
  const index = reserves.findIndex(item => item.id === reserveId);
  if (index < 0) reserves.push(reserve); else reserves[index] = reserve;
  renderFutureReserves(); $('#future-reserve-dialog').close();
}));
$('#category-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const f = event.currentTarget.elements, type = event.currentTarget.dataset.type, categoryId = event.currentTarget.dataset.id;
  const description = f.description.value.trim(), letter = f.letter.value.toUpperCase();
  if (!description || !/^[A-Z]$/.test(letter)) throw new Error('Informe uma descrição e uma letra de A a Z.');
  if (parameterDraft.categories[type].some(c => c.id !== categoryId && c.description.toLocaleLowerCase('pt-BR') === description.toLocaleLowerCase('pt-BR'))) throw new Error('Já existe uma classificação com essa descrição.');
  const category = { id: categoryId || id(), description, letter, indicateCongregation: type === 'income' && !!f.indicateCongregation.checked, maintenanceFee: type === 'income' && !!f.maintenanceFee.checked, fixedExpense: type === 'expense' && !!f.fixedExpense.checked };
  const categories = structuredClone(parameterDraft.categories);
  const i = categories[type].findIndex(c => c.id === categoryId);
  if (i < 0) categories[type].push(category); else categories[type][i] = category;
  await persistCategories(categories);
  $('#category-dialog').close(); renderCategories();
}));
function renderDocumentCategories() {
  $('#document-categories').innerHTML = [...(parameterDraft.documentCategories || [])]
    .sort((a, b) => a.priority - b.priority || a.description.localeCompare(b.description, 'pt-BR'))
    .map(c => `<div class="list-row"><span><strong>${escapeHtml(c.description)}</strong><small>Prioridade: ${c.priority}</small></span><div class="actions"><button type="button" class="text-button" data-document-category-edit="${escapeHtml(c.id)}">Editar</button><button type="button" class="text-button danger" data-document-category-delete="${escapeHtml(c.id)}">Excluir</button></div></div>`).join('') || '<p class="hint">Nenhuma classificação cadastrada.</p>';
}
function openDocumentCategory(categoryId = '') {
  const c = parameterDraft.documentCategories.find(item => item.id === categoryId);
  const form = $('#document-category-form');
  form.dataset.id = categoryId;
  form.elements.description.value = c?.description || '';
  form.elements.priority.value = c ? String(c.priority) : '';
  $('#document-category-dialog').showModal();
}
$('#add-document-category').onclick = () => openDocumentCategory();
$('#document-categories').addEventListener('click', run(async event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.documentCategoryEdit) openDocumentCategory(button.dataset.documentCategoryEdit);
  if (button.dataset.documentCategoryDelete && await message('Excluir classificação', 'A classificação será removida ao salvar os parâmetros. Documentos existentes manterão a descrição e prioridade registradas.', true, 'Excluir')) {
    parameterDraft.documentCategories = parameterDraft.documentCategories.filter(c => c.id !== button.dataset.documentCategoryDelete);
    renderDocumentCategories();
  }
}));
$('#document-category-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const form = event.currentTarget, categoryId = form.dataset.id;
  const description = form.elements.description.value.trim(), raw = form.elements.priority.value.trim(), priority = Number(raw);
  if (!description || !/^-?\d+$/.test(raw) || !Number.isSafeInteger(priority)) throw new Error('Informe descrição e prioridade inteira válida.');
  if (parameterDraft.documentCategories.some(c => c.id !== categoryId && c.description.toLocaleLowerCase('pt-BR') === description.toLocaleLowerCase('pt-BR'))) throw new Error('Já existe uma classificação com essa descrição.');
  const category = { id: categoryId || id(), description, priority };
  const index = parameterDraft.documentCategories.findIndex(c => c.id === categoryId);
  if (index < 0) parameterDraft.documentCategories.push(category); else parameterDraft.documentCategories[index] = category;
  renderDocumentCategories(); $('#document-category-dialog').close();
}));
$('#parameters-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  if (savingCategories) throw new Error('Aguarde a gravação da classificação.');
  const token = parametersOpenToken;
  for (const key of ['congregation', 'city', 'state', 'address']) parameterDraft[key] = event.currentTarget.elements[key].value.trim();
  parameterDraft.maintenancePerPublisher = optionalMoney(event.currentTarget.elements.maintenancePerPublisher.value, 'taxa por publicador');
  const password = event.currentTarget.elements.statementPassword.value;
  if (password) {
    const encrypted = await window.api.encryptPassword(password);
    if (token !== parametersOpenToken || !$('#parameters-dialog').open) return;
    parameterDraft.statementPassword = encrypted;
  }
  else delete parameterDraft.statementPassword;
  await window.api.saveParameters(parameterDraft);
  parameters = parameterDraft; $('#parameters-dialog').close(); render();
}));
function openBalances() {
  const f = $('#balances-form').elements;
  for (const a of accounts) f[a].value = inputMoney(data.opening[a]);
  f.reserveOpening.value = inputMoney(data.reserveOpening);
  data.reserveOpenings ||= {};
  $('#reserve-opening-fields').innerHTML = futureReserves().map(reserve =>
    `<label>${escapeHtml(reserve.name)}<input name="reserveOpening-${escapeHtml(reserve.id)}" inputmode="decimal" value="${inputMoney(data.reserveOpenings[reserve.id] || 0)}"></label>`).join('') || '<p class="hint">Nenhuma reserva futura cadastrada.</p>';
  $('#balances-dialog').showModal();
}
$('#open-balances').onclick = openBalances;
$('#previous').onclick = run(async () => {
  const previous = await window.api.previous(month);
  if (!await message('Resgatar saldos', 'Substituir os valores desta tela pelos saldos finais do mês anterior? Salve para confirmar.', true, 'Resgatar')) return;
  const f = $('#balances-form').elements;
  for (const a of accounts) f[a].value = inputMoney(previous.closing[a]);
  f.reserveOpening.value = inputMoney(previous.reserve);
  for (const reserve of futureReserves()) {
    const field = f[`reserveOpening-${reserve.id}`];
    if (field) field.value = inputMoney(previous.reserveBalances?.[reserve.id] || 0);
  }
});
$('#balances-form').addEventListener('submit', run(async event => {
  event.preventDefault(); const f = event.currentTarget.elements, next = settings();
  for (const a of accounts) next.opening[a] = parseMoney(f[a].value, labels[a], true);
  next.reserveOpening = parseMoney(f.reserveOpening.value, 'reserva inicial');
  next.reserveOpenings = {};
  for (const reserve of futureReserves()) {
    const field = f[`reserveOpening-${reserve.id}`];
    if (field) next.reserveOpenings[reserve.id] = parseMoney(field.value, reserve.name);
  }
  await save(next); $('#balances-dialog').close();
}));
function showReserve() {
  const manual = data.reserveMovements.map(m => ({ ...m, automatic: false }));
  const automatic = data.entries.filter(e => e.reserveUsed).map(e => ({ id: e.id, date: e.date, description: e.description, amount: e.reserveUsed, reserveId: e.reserveId, type: 'decrease', automatic: true }));
  const rows = [...manual, ...automatic].sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description, 'pt-BR'));
  const s = calculate();
  $('#reserve-summary-dialog').innerHTML = futureReserves().map(reserve =>
    `<div class="summary-row"><span>${escapeHtml(reserve.name)}</span><strong>${money(s.reserveBalances[reserve.id] || 0)}</strong></div>`).join('') || '<p class="hint">Nenhuma reserva futura cadastrada.</p>';
  $('#reserve-list').innerHTML = rows.map(r => {
    const reserve = r.automatic ? reserveName(r.reserveId) : reserveName(r.reserveId);
    return `<div class="list-row"><span><strong>${escapeHtml(r.description)}</strong><small>${dateBR(r.date)} · ${reserve ? `${escapeHtml(reserve)} · ` : ''}${r.automatic ? 'Baixa por despesa' : r.type === 'increase' ? 'Acréscimo' : 'Diminuição'} · ${money(r.amount)}</small></span>${r.automatic ? `<button class="text-button" data-reserve-entry="${escapeHtml(r.id)}">Editar lançamento</button>` : `<div class="actions"><button class="text-button" data-reserve-edit="${escapeHtml(r.id)}">Editar</button><button class="text-button danger" data-reserve-delete="${escapeHtml(r.id)}">Excluir</button></div>`}</div>`;
  }).join('') || '<p>Nenhuma movimentação neste mês.</p>';
}
$('#open-reserve').onclick = () => { showReserve(); $('#reserve-dialog').showModal(); };
function editReserve(movement) {
  const form = $('#reserve-form'), f = form.elements;
  form.dataset.id = movement?.id || '';
  f.type.value = movement?.type || 'increase'; f.date.value = movement?.date || `${month}-01`;
  f.reserveId.innerHTML = enabledFutureReserves(f.date.value).map(reserve => `<option value="${escapeHtml(reserve.id)}">${escapeHtml(reserve.name)}</option>`).join('');
  if (!f.reserveId.innerHTML) f.reserveId.innerHTML = '<option value="">Nenhuma reserva habilitada</option>';
  if (movement?.reserveId && !enabledFutureReserves(f.date.value).some(reserve => reserve.id === movement.reserveId)) {
    f.reserveId.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(movement.reserveId)}">${escapeHtml(reserveName(movement.reserveId) || 'Reserva removida')} (fora do período atual)</option>`);
  }
  f.reserveId.value = movement?.reserveId || '';
  f.description.value = movement?.description || ''; f.amount.value = movement ? inputMoney(movement.amount) : '';
  $('#reserve-edit-dialog').showModal();
}
$('#add-reserve').onclick = () => editReserve();
$('#reserve-form').elements.date.addEventListener('change', () => {
  const f = $('#reserve-form').elements;
  f.reserveId.innerHTML = enabledFutureReserves(f.date.value).map(reserve => `<option value="${escapeHtml(reserve.id)}">${escapeHtml(reserve.name)}</option>`).join('');
  if (!f.reserveId.innerHTML) f.reserveId.innerHTML = '<option value="">Nenhuma reserva habilitada</option>';
});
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
  if (!f.reserveId.value) throw new Error('Selecione uma reserva futura habilitada.');
  if (!enabledFutureReserves(f.date.value).some(reserve => reserve.id === f.reserveId.value)) throw new Error('A reserva selecionada não está habilitada nesta data.');
  const movement = { id: movementId || id(), type: f.type.value, date: f.date.value, reserveId: f.reserveId.value, description: f.description.value.trim(), amount: parseMoney(f.amount.value, 'movimentação da reserva') };
  const next = settings(), i = next.reserveMovements.findIndex(m => m.id === movementId);
  if (i < 0) next.reserveMovements.push(movement); else next.reserveMovements[i] = movement;
  await save(next); $('#reserve-edit-dialog').close(); showReserve();
}));
$('#open-reserve-statement').onclick = () => {
  const form = $('#reserve-statement-form');
  form.elements.reserveId.innerHTML = futureReserves().map(reserve =>
    `<option value="${escapeHtml(reserve.id)}">${escapeHtml(reserve.name)}</option>`).join('');
  form.elements.reserveId.disabled = !futureReserves().length;
  form.elements.start.value = `${today.getFullYear()}-01-01`;
  form.elements.end.value = `${today.getFullYear()}-12-31`;
  $('#reserve-statement-preview').innerHTML = futureReserves().length ? '<p class="hint">Informe o período e consulte para visualizar.</p>' : '<p class="hint">Cadastre uma reserva futura antes de emitir o extrato.</p>';
  $('#reserve-statement-dialog').showModal();
  if (futureReserves().length) refreshReserveStatementPreview().catch(error => message('Não foi possível consultar', error.message));
};
async function refreshReserveStatementPreview() {
  const form = $('#reserve-statement-form'), f = form.elements;
  if (!f.reserveId.value) return;
  const reserve = futureReserves().find(item => item.id === f.reserveId.value);
  const report = await window.api.reserveStatement(f.reserveId.value, reserve.name, f.start.value, f.end.value);
  $('#reserve-statement-preview').innerHTML =
    `<div class="summary-row"><span>Saldo inicial</span><strong>${money(report.initial)}</strong></div>` +
    `<div class="summary-row"><span>Entradas no período</span><strong>${money(report.entries)}</strong></div>` +
    `<div class="summary-row"><span>Saídas no período</span><strong>${money(report.exits)}</strong></div>` +
    `<div class="summary-row total"><span>Saldo final</span><strong>${money(report.final)}</strong></div>` +
    (report.rows.length ? report.rows.map(row => `<div class="list-row"><span><strong>${escapeHtml(row.description)}</strong><small>${dateBR(row.date)} · ${row.type === 'increase' || row.type === 'opening' ? 'Entrada' : 'Saída'} · Saldo ${money(row.balance)}</small></span><strong>${row.type === 'decrease' ? '−' : '+'}${money(row.amount)}</strong></div>`).join('') : '<p class="hint">Nenhuma movimentação no período.</p>');
}
$('#reserve-statement-form').elements.reserveId.addEventListener('change', () => refreshReserveStatementPreview().catch(error => message('Não foi possível consultar', error.message)));
$('#reserve-statement-form').elements.start.addEventListener('change', () => refreshReserveStatementPreview().catch(error => message('Não foi possível consultar', error.message)));
$('#reserve-statement-form').elements.end.addEventListener('change', () => refreshReserveStatementPreview().catch(error => message('Não foi possível consultar', error.message)));
$('#reserve-statement-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const f = event.currentTarget.elements;
  const reserve = futureReserves().find(item => item.id === f.reserveId.value);
  if (!reserve) throw new Error('Selecione uma reserva futura.');
  await window.api.exportReserveStatement(reserve.id, reserve.name, f.start.value, f.end.value);
  $('#reserve-statement-dialog').close();
}));
let displayedAttachments = [];
let previewAttachment = null, previewUrl = null;
function clearAttachmentPreview() {
  $('#attachment-preview-content').replaceChildren();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  previewAttachment = null;
}
function showAttachmentPreview(attachment) {
  const extension = attachment?.name?.split('.').pop().toLowerCase();
  const type = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }[extension];
  if (!type || typeof attachment.data !== 'string') throw new Error('Não é possível visualizar este arquivo. Use um PDF, PNG ou JPEG.');
  if (extension === 'pdf' && window.api.previewPdf) {
    window.api.previewPdf(attachment).catch(error => message('Não foi possível visualizar', error.message));
    return;
  }
  const bytes = Uint8Array.from(atob(attachment.data), c => c.charCodeAt(0));
  clearAttachmentPreview();
  previewAttachment = attachment;
  previewUrl = URL.createObjectURL(new Blob([bytes], { type }));
  const viewer = document.createElement(extension === 'pdf' ? 'iframe' : 'img');
  if (extension === 'pdf') viewer.title = `Documento: ${attachment.name}`;
  else viewer.alt = attachment.name;
  viewer.src = previewUrl;
  $('#attachment-preview-name').textContent = attachment.name;
  $('#attachment-preview-content').replaceChildren(viewer);
  $('#attachment-preview-dialog').showModal();
}
$('#attachment-preview-dialog').addEventListener('close', clearAttachmentPreview);
$('#attachment-preview-download').onclick = run(async () => {
  if (!previewAttachment) throw new Error('Nenhum documento selecionado.');
  await window.api.saveAttachment(previewAttachment);
});
function showAttachments(entry) {
  displayedAttachments = [];
  if (entry.attachment) displayedAttachments.push({ label: 'Documento do lançamento', description: entry.description, attachment: entry.attachment });
  for (const receipt of entry.receipts) {
    if (receipt.attachment) displayedAttachments.push({ label: `${receipt.company} · ${receipt.document} · ${money(receipt.amount)}`, description: receipt.description, attachment: receipt.attachment });
    if (receipt.difference?.attachment) displayedAttachments.push({ label: `Diferença · ${receipt.company} · ${receipt.document} · ${money(receipt.difference.amount)}`, description: receipt.difference.description, attachment: receipt.difference.attachment });
  }
  $('#attachments-list').innerHTML = displayedAttachments.map((item, i) => `<div class="list-row"><span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.attachment.name)}</small><small>${escapeHtml(item.description)}</small></span><div class="actions"><button class="secondary" data-attachment-preview="${i}">Visualizar</button><button class="secondary" data-attachment="${i}">Baixar original</button>${/\.(png|jpe?g)$/i.test(item.attachment.name) ? `<button class="secondary" data-attachment-pdf="${i}">Baixar PDF</button>` : ''}</div></div>`).join('');
  $('#attachments-dialog').showModal();
}
$('#attachments-list').addEventListener('click', run(async event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.attachmentPreview !== undefined) {
    showAttachmentPreview(displayedAttachments[Number(button.dataset.attachmentPreview)].attachment);
    return;
  }
  const asPdf = button.dataset.attachmentPdf !== undefined;
  const i = Number(asPdf ? button.dataset.attachmentPdf : button.dataset.attachment);
  await window.api.saveAttachment(displayedAttachments[i].attachment, asPdf);
}));
let entryViewAttachments = [];
function showEntryView(entry) {
  const typeName = { income: 'Entrada', expense: 'Saída', transfer: 'Transferência' }[entry.type];
  const fields = [
    ['Data', dateBR(entry.date)],
    ['Tipo', typeName],
    ['Valor', money(entry.amount)],
    ['Documento / PIX', entry.document || 'Não informado'],
    ['Conta / origem', labels[entry.account]],
    ...(entry.type === 'transfer' ? [['Destino', labels[entry.destination]]] : [['Classificação', entry.category || 'Não informada']]),
    ['Histórico', entry.description],
    ...(entry.congregationName ? [['Congregação', entry.congregationName]] : []),
    ...(entry.referenceMonth ? [['Mês de referência', entry.referenceMonth.split('-').reverse().join('/')]] : []),
    ...(entry.type === 'expense' && entry.reserveUsed ? [['Reserva futura', reserveName(entry.reserveId) || 'Não identificada'], ['Valor usado da reserva', money(entry.reserveUsed)]] : [])
  ];
  const fieldHtml = fields.map(([label, value]) => `<div class="entry-view-field"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
  entryViewAttachments = [];
  if (entry.attachment) entryViewAttachments.push({ label: 'Documento do lançamento', attachment: entry.attachment });
  for (const receipt of entry.receipts || []) {
    if (receipt.attachment) entryViewAttachments.push({ label: `Comprovante · ${receipt.company || ''} · ${receipt.document || ''}`.replace(/ · $/, ''), attachment: receipt.attachment });
    if (receipt.difference?.attachment) entryViewAttachments.push({ label: `Recibo da diferença · ${receipt.company || ''} · ${receipt.document || ''}`.replace(/ · $/, ''), attachment: receipt.difference.attachment });
  }
  const receiptHtml = (entry.receipts || []).length
    ? `<section class="entry-view-section"><h3>Notas e comprovantes</h3>${entry.receipts.map(receipt =>
      `<div class="entry-view-line"><strong>${escapeHtml(receipt.company)} · ${escapeHtml(receipt.document)}</strong><span>${dateBR(receipt.date)} · ${escapeHtml(receipt.description)} · ${money(receipt.amount)}${receipt.difference ? ` · Diferença ${money(receipt.difference.amount)} (${escapeHtml(receipt.difference.description)})` : ''}</span></div>`).join('')}</section>`
    : '';
  const attachmentHtml = entryViewAttachments.length
    ? `<section class="entry-view-section"><h3>Documentos anexados</h3>${entryViewAttachments.map((item, index) =>
      `<div class="entry-view-document"><span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.attachment.name)}</small></span><button type="button" class="secondary" data-entry-view-attachment="${index}">Visualizar</button></div>`).join('')}</section>`
    : '<p class="hint">Nenhum documento anexado.</p>';
  $('#entry-view-content').innerHTML = `<div class="entry-view-grid">${fieldHtml}</div>${receiptHtml}${attachmentHtml}`;
  $('#entry-view-dialog').showModal();
}
$('#entry-view-content').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-entry-view-attachment]');
  if (!button) return;
  const item = entryViewAttachments[Number(button.dataset.entryViewAttachment)];
  if (item) showAttachmentPreview(item.attachment);
}));
function showReserveDetail(reserveId) {
  const reserve = futureReserves().find(item => item.id === reserveId);
  if (!reserve) throw new Error('Reserva futura não encontrada.');
  const opening = data.reserveOpenings?.[reserveId] || 0;
  const movements = (data.reserveMovements || [])
    .filter(movement => movement.reserveId === reserveId)
    .map(movement => ({ date: movement.date, description: movement.description, amount: movement.amount, type: movement.type }));
  for (const entry of data.entries) {
    if (entry.reserveId === reserveId && entry.reserveUsed) movements.push({
      date: entry.date,
      description: entry.description,
      amount: entry.reserveUsed,
      type: 'decrease',
      document: entry.document
    });
  }
  movements.sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description, 'pt-BR'));
  let balance = opening;
  const rows = movements.map(movement => {
    balance += movement.type === 'increase' ? movement.amount : -movement.amount;
    return `<div class="entry-view-document"><span><strong>${escapeHtml(movement.description)}</strong><small>${dateBR(movement.date)}${movement.document ? ` · Documento ${escapeHtml(movement.document)}` : ''}</small></span><strong class="${movement.type === 'decrease' ? 'amount-expense' : 'amount-income'}">${movement.type === 'decrease' ? '−' : '+'}${money(movement.amount)}</strong></div>`;
  }).join('');
  $('#reserve-detail-title').textContent = reserve.name;
  $('#reserve-detail-content').innerHTML =
    `<div class="entry-view-grid three-columns"><div class="entry-view-field"><span>Saldo inicial do mês</span><strong>${money(opening)}</strong></div><div class="entry-view-field"><span>Saldo final do mês</span><strong>${money(balance)}</strong></div></div>` +
    `<section class="entry-view-section"><h3>Movimentações do mês</h3>${rows || '<p class="hint">Nenhuma movimentação neste mês.</p>'}</section>`;
  $('#reserve-detail-dialog').showModal();
}
$('#reserve-summary').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-reserve-detail]');
  if (button) showReserveDetail(button.dataset.reserveDetail);
}));
function documentCategoryOptions() {
  return '<option value="">Selecione uma classificação</option>' + [...(parameters.documentCategories || [])]
    .sort((a, b) => a.priority - b.priority || a.description.localeCompare(b.description, 'pt-BR'))
    .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.description)} · prioridade ${c.priority}</option>`).join('');
}
function currentDocumentCategory(document) {
  return (parameters.documentCategories || []).find(c => c.id === document.categoryId) || { description: document.category, priority: document.priority };
}
function renderMonthDocuments() {
  $('#month-documents').innerHTML = [...(data.documents || [])]
    .sort((a, b) => currentDocumentCategory(a).priority - currentDocumentCategory(b).priority || a.description.localeCompare(b.description, 'pt-BR'))
    .map(d => {
      const category = currentDocumentCategory(d);
      return `<div class="list-row"><span><strong>${escapeHtml(category.description)}</strong><small>${escapeHtml(d.description)} · prioridade ${category.priority}</small><small>${escapeHtml(d.attachment.name)}</small></span><div class="actions"><button type="button" class="secondary" data-document-action="preview" data-id="${escapeHtml(d.id)}">Visualizar</button><button type="button" class="text-button" data-document-action="edit" data-id="${escapeHtml(d.id)}">Editar</button><button type="button" class="text-button danger" data-document-action="delete" data-id="${escapeHtml(d.id)}">Excluir</button></div></div>`;
    }).join('') || '<p class="hint">Nenhum documento neste mês.</p>';
}
let monthDocumentDraft = null, monthDocumentBusy = false, monthDocumentToken = 0;
function openMonthDocument(documentId = '') {
  monthDocumentToken++;
  const document = (data.documents || []).find(d => d.id === documentId);
  const form = $('#month-document-form');
  form.dataset.id = documentId;
  form.elements.category.innerHTML = documentCategoryOptions();
  if (document && !(parameters.documentCategories || []).some(c => c.id === document.categoryId))
    form.elements.category.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(document.categoryId)}">${escapeHtml(document.category)} (cadastro removido)</option>`);
  form.elements.category.value = document?.categoryId || '';
  form.elements.description.value = document?.description || '';
  form.elements.hasPassword.checked = false;
  form.elements.password.value = '';
  $('#month-document-password-label').hidden = true;
  monthDocumentDraft = document?.attachment || null;
  $('#month-document-file').textContent = attachmentName(monthDocumentDraft);
  $('#month-document-dialog').showModal();
}
$('#add-month-document').onclick = () => openMonthDocument();
$('#month-document-dialog').addEventListener('close', () => {
  monthDocumentToken++;
  $('#month-document-form').elements.password.value = '';
  monthDocumentDraft = null;
});
$('#month-document-form').elements.hasPassword.addEventListener('change', event => {
  $('#month-document-password-label').hidden = !event.currentTarget.checked;
  if (!event.currentTarget.checked) $('#month-document-form').elements.password.value = '';
});
$('#month-document-pick').onclick = run(async () => {
  const token = monthDocumentToken;
  const attachment = await window.api.pickAttachment();
  if (token !== monthDocumentToken || !$('#month-document-dialog').open) return;
  if (attachment) { monthDocumentToken++; monthDocumentDraft = attachment; }
  $('#month-document-file').textContent = attachmentName(monthDocumentDraft);
});
$('#month-document-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  if (monthDocumentBusy) throw new Error('Aguarde o processamento do documento.');
  const form = event.currentTarget, old = (data.documents || []).find(d => d.id === form.dataset.id);
  const category = (parameters.documentCategories || []).find(c => c.id === form.elements.category.value) ||
    (old?.categoryId === form.elements.category.value ? currentDocumentCategory(old) : null);
  const description = form.elements.description.value.trim(), categoryId = form.elements.category.value;
  if (!category || !description || !monthDocumentDraft) throw new Error('Informe classificação, histórico e arquivo.');
  const original = monthDocumentDraft, token = monthDocumentToken, selectedMonth = month;
  const hasPassword = form.elements.hasPassword.checked;
  if (hasPassword && !/\.pdf$/i.test(original.name)) throw new Error('A remoção de senha é disponível apenas para arquivos PDF.');
  if (hasPassword && !form.elements.password.value) throw new Error('Informe a senha do PDF.');
  monthDocumentBusy = true;
  try {
    let attachment = original;
    if (hasPassword) {
      try { attachment = await window.api.unlockPdf(original, form.elements.password.value); }
      catch (error) { throw new Error(error.message.replace(/^Error invoking remote method 'attachment:unlock-pdf':\s*(?:Error:\s*)?/, '')); }
      finally { if (token === monthDocumentToken) form.elements.password.value = ''; }
    }
    if (token !== monthDocumentToken || selectedMonth !== month || !$('#month-document-dialog').open) return;
    const doc = { ...old, id: old?.id || id(), categoryId, category: category.description, priority: category.priority, description, attachment };
    if (old && old.attachment !== original) delete doc.bank;
    const next = settings(); next.documents ||= [];
    const index = next.documents.findIndex(d => d.id === doc.id);
    if (index < 0) next.documents.push(doc); else next.documents[index] = doc;
    await save(next); $('#month-document-dialog').close();
  } finally { monthDocumentBusy = false; }
}));
$('#month-documents').addEventListener('click', run(async event => {
  const button = event.target.closest('button'); if (!button) return;
  const document = (data.documents || []).find(d => d.id === button.dataset.id);
  if (!document) throw new Error('Documento não encontrado.');
  if (button.dataset.documentAction === 'preview') showAttachmentPreview(document.attachment);
  if (button.dataset.documentAction === 'edit') openMonthDocument(document.id);
  if (button.dataset.documentAction === 'delete' && await message('Excluir documento', 'Remover este documento dos dados do mês?', true, 'Excluir')) {
    const next = settings(); next.documents = next.documents.filter(d => d.id !== document.id); await save(next);
  }
}));

let statementAttachment = null, statementDraft = null, statementBusy = false, statementReadToken = 0;
function statementDuplicates(entry, existing) {
  return existing.filter(e => e.date === entry.date && e.amount === entry.amount &&
    e.document.trim().toLocaleLowerCase('pt-BR') === entry.document.trim().toLocaleLowerCase('pt-BR'));
}
$('#read-statement').onclick = run(async () => {
  const form = $('#statement-form');
  statementAttachment = null; statementDraft = null;
  const token = ++statementReadToken;
  form.elements.bank.value = 'next';
  form.elements.password.value = '';
  if (parameters.statementPassword) {
    const password = await window.api.decryptPassword(parameters.statementPassword);
    if (token !== statementReadToken) return;
    form.elements.password.value = password;
  }
  form.elements.account.innerHTML = accountOptions(); form.elements.account.value = 'bank';
  for (const type of ['income', 'expense']) {
    const categories = sortedCategories(parameters.categories[type]);
    form.elements[type].innerHTML = '<option value="">Selecione uma classificação</option>' + categories.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.description)}</option>`).join('');
    const suggested = categories.find(c => c.description.toLocaleLowerCase('pt-BR') === (type === 'income' ? 'outras receitas' : 'outras despesas'));
    form.elements[type].value = suggested?.id || '';
  }
  form.elements.documentCategory.innerHTML = documentCategoryOptions();
  form.elements.description.value = 'Extrato bancário';
  $('#statement-month').textContent = month.split('-').reverse().join('/');
  $('#statement-file').textContent = 'Nenhum arquivo selecionado';
  $('#statement-dialog').showModal();
});
$('#statement-dialog').addEventListener('close', () => { statementReadToken++; $('#statement-form').elements.password.value = ''; statementAttachment = null; });
$('#statement-pick').onclick = run(async () => {
  const attachment = await window.api.pickAttachment();
  if (attachment && !/\.pdf$/i.test(attachment.name)) throw new Error('Selecione um arquivo PDF.');
  if (attachment) statementAttachment = attachment;
  $('#statement-file').textContent = attachmentName(statementAttachment);
});
$('#statement-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  if (statementBusy) throw new Error('Aguarde a leitura do extrato.');
  const f = event.currentTarget.elements;
  const income = parameters.categories.income.find(c => c.id === f.income.value);
  const expense = parameters.categories.expense.find(c => c.id === f.expense.value);
  const category = (parameters.documentCategories || []).find(c => c.id === f.documentCategory.value);
  const description = f.description.value.trim(), account = f.account.value, bank = f.bank.value, selectedMonth = month;
  if (!statementAttachment || !income || !expense || !category || !description || !accounts.includes(account) || bank !== 'next')
    throw new Error('Selecione o banco, o PDF, a conta, as classificações e informe o histórico.');
  statementBusy = true;
  const token = ++statementReadToken;
  let result;
  try { result = await window.api.readStatement(statementAttachment, f.password.value, selectedMonth, bank); }
  catch (error) {
    throw new Error(error.message.replace(/^Error invoking remote method 'statement:read':\s*(?:Error:\s*)?/, ''));
  }
  finally { f.password.value = ''; statementBusy = false; }
  if (token !== statementReadToken || selectedMonth !== month || !$('#statement-dialog').open) return;
  statementDraft = { ...result, month: selectedMonth, account, bank, income, expense, category, description };
  const preceding = [];
  $('#statement-review-list').innerHTML = `<p>Banco: Next · Mês: ${escapeHtml(selectedMonth)} · Conta: ${escapeHtml(labels[account])} · Documento: ${escapeHtml(category.description)}</p>` + result.entries.map((entry, index) => {
    const matches = statementDuplicates(entry, [...data.entries, ...preceding]);
    preceding.push(entry);
    const warning = matches.length ? `<small class="warning">Possível duplicado (${matches.length}): ${matches.map(e => escapeHtml(e.description)).join('; ')}</small>` : '';
    const options = sortedCategories(parameters.categories[entry.type]).map(c => `<option value="${escapeHtml(c.id)}"${c.id === statementDraft[entry.type].id ? ' selected' : ''}>${escapeHtml(c.description)} (${escapeHtml(c.letter)})${c.indicateCongregation ? ' · requer congregação' : ''}</option>`).join('');
    const showCongregation = entry.type === 'income' && statementDraft[entry.type].indicateCongregation;
    const showReference = entry.type === 'income' && statementDraft[entry.type].maintenanceFee;
    return `<section class="statement-review-row"><label class="check"><input type="checkbox" data-statement-index="${index}"${matches.length ? '' : ' checked'}><strong>${dateBR(entry.date)} · ${entry.type === 'income' ? 'Entrada' : 'Saída'} · ${money(entry.amount)} · documento ${escapeHtml(entry.document)}</strong></label><small>Histórico do extrato: ${escapeHtml(entry.description)}</small>${warning}<label>Classificação<select data-statement-category="${index}">${options}</select></label><div data-statement-congregation-section="${index}"${showCongregation ? '' : ' hidden'}><label>Congregação<select data-statement-congregation="${index}">${congregationOptions()}</select></label><p class="hint" data-statement-congregation-info="${index}">Selecione a congregação para conferir os valores.</p></div><label data-statement-reference-section="${index}"${showReference ? '' : ' hidden'}>Mês de referência da manutenção<input type="month" data-statement-reference="${index}" value="${escapeHtml(entry.date.slice(0, 7))}"></label><label>Histórico do lançamento<input data-statement-description="${index}" value="${escapeHtml(capitalizedHistory(entry.description))}"></label></section>`;
  }).join('');
  updateStatementSelectionButtons();
  $('#statement-dialog').close();
  $('#statement-review-dialog').showModal();
}));
function updateStatementSelectionButtons() {
  const inputs = [...$('#statement-review-list').querySelectorAll('[data-statement-index]')];
  $('#statement-select-all').disabled = inputs.every(input => input.checked);
  $('#statement-deselect-all').disabled = inputs.every(input => !input.checked);
}
function setStatementSelection(checked) {
  for (const input of $('#statement-review-list').querySelectorAll('[data-statement-index]')) input.checked = checked;
  updateStatementSelectionButtons();
}
$('#statement-select-all').onclick = () => setStatementSelection(true);
$('#statement-deselect-all').onclick = () => setStatementSelection(false);
$('#statement-review-list').addEventListener('change', event => {
  if (event.target.closest('[data-statement-index]')) { updateStatementSelectionButtons(); return; }
  const categorySelect = event.target.closest('[data-statement-category]');
  const congregationSelect = event.target.closest('[data-statement-congregation]');
  if ((!categorySelect && !congregationSelect) || !statementDraft) return;
  const index = Number(categorySelect ? categorySelect.dataset.statementCategory : congregationSelect.dataset.statementCongregation), entry = statementDraft.entries[index];
  if (!entry) return;
  const list = $('#statement-review-list');
  const select = list.querySelector(`[data-statement-category="${index}"]`);
  const congregationField = list.querySelector(`[data-statement-congregation="${index}"]`);
  const section = list.querySelector(`[data-statement-congregation-section="${index}"]`);
  const info = list.querySelector(`[data-statement-congregation-info="${index}"]`);
  const description = list.querySelector(`[data-statement-description="${index}"]`);
  const category = parameters.categories[entry.type].find(c => c.id === select?.value);
  const enabled = entry.type === 'income' && !!category?.indicateCongregation;
  if (section) section.hidden = !enabled;
  const referenceSection = list.querySelector(`[data-statement-reference-section="${index}"]`);
  if (referenceSection) referenceSection.hidden = !(entry.type === 'income' && category?.maintenanceFee);
  if (categorySelect && congregationField && !enabled) congregationField.value = '';
  const congregation = enabled ? (parameters.congregations || []).find(c => c.id === congregationField?.value) : null;
  if (info) info.textContent = congregationInfo(congregation);
  if (description) description.value = suggestedDescription(category?.description || '', entry.document, congregation);
});
$('#statement-review-dialog').addEventListener('close', () => { statementDraft = null; });
$('#statement-review-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  if (!statementDraft || statementDraft.month !== month || statementBusy) throw new Error('A revisão do extrato não está mais disponível.');
  const selected = [...$('#statement-review-list').querySelectorAll('[data-statement-index]')].filter(input => input.checked).map(input => Number(input.dataset.statementIndex));
  if (selected.some(i => !Number.isInteger(i) || i < 0 || i >= statementDraft.entries.length) || new Set(selected).size !== selected.length) throw new Error('Seleção de lançamentos inválida.');
  if (!selected.length) {
    const draftToConfirm = statementDraft;
    statementBusy = true;
    let confirmed;
    try { confirmed = await message('Salvar sem lançamentos', 'Deseja salvar o extrato sem importar nenhum lançamento?', true, 'Salvar extrato'); }
    finally { statementBusy = false; }
    if (!confirmed || statementDraft !== draftToConfirm || draftToConfirm.month !== month || !$('#statement-review-dialog').open) return;
  }
  const next = settings(); next.documents ||= [];
  for (const index of selected) {
    const entry = statementDraft.entries[index];
    const select = $('#statement-review-list').querySelector(`[data-statement-category="${index}"]`);
    const field = $('#statement-review-list').querySelector(`[data-statement-description="${index}"]`);
    const category = parameters.categories[entry.type].find(c => c.id === select?.value);
    const description = field ? normalizeTypedHistory(field.value.trim()) : '';
    if (!category || !description) throw new Error(`Confira a classificação e o histórico do lançamento ${index + 1}.`);
    const congregationField = $('#statement-review-list').querySelector(`[data-statement-congregation="${index}"]`);
    const congregation = entry.type === 'income' && category.indicateCongregation ? (parameters.congregations || []).find(c => c.id === congregationField?.value) : null;
    if (entry.type === 'income' && category.indicateCongregation && !congregation) throw new Error(`Selecione uma congregação para o lançamento ${index + 1}.`);
    const reference = $('#statement-review-list').querySelector(`[data-statement-reference="${index}"]`)?.value;
    if (entry.type === 'income' && category.maintenanceFee && !/^\d{4}-(0[1-9]|1[0-2])$/.test(reference || '')) throw new Error(`Informe o mês de referência do lançamento ${index + 1}.`);
    next.entries.push({ ...entry, description, id: id(), account: statementDraft.account, destination: '', category: category.description, categoryId: category.id, categoryLetter: category.letter, reserveUsed: 0, attachment: null, receipts: [], ...(congregation ? { congregationId: congregation.id, congregationName: congregation.name } : {}), ...(entry.type === 'income' && category.maintenanceFee ? { maintenanceFee: true, referenceMonth: reference } : {}) });
  }
  const c = statementDraft.category;
  next.documents.push({ id: id(), categoryId: c.id, category: c.description, priority: c.priority, description: statementDraft.description, bank: statementDraft.bank, attachment: statementDraft.attachment });
  statementBusy = true;
  try { await save(next); } finally { statementBusy = false; }
  $('#statement-review-dialog').close();
  await message('Importação concluída', `${selected.length} lançamento(s) e o extrato foram salvos. Confira os lançamentos e suas classificações.`);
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
  await refreshReportFolder();
  if (await message('PDFs gerados', `${files.length} arquivo(s) gerado(s).\n\n${files[0]}`, true, 'Abrir S-26')) await window.api.open(files[0]);
});
$('#open-report-folder').onclick = run(async () => {
  await window.api.openReportFolder(month);
});
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => $(`#${button.dataset.close}`).close();
function openDataExport() {
  $('#data-export-start').value = month;
  $('#data-export-year').value = month.slice(0, 4);
  $('#data-export-type').value = 'parameters';
  $('#data-export-start-label').hidden = true;
  $('#data-export-year-label').hidden = true;
  $('#data-export-dialog').showModal();
}
$('#data-export-type').addEventListener('change', event => {
  $('#data-export-start-label').hidden = !['month', 'quarter'].includes(event.target.value);
  $('#data-export-year-label').hidden = event.target.value !== 'year';
});
$('#data-export-form').addEventListener('submit', run(async event => {
  event.preventDefault();
  const type = $('#data-export-type').value;
  let start = $('#data-export-start').value;
  if (type === 'year') {
    const year = $('#data-export-year').value.trim();
    if (!/^\d{1,4}$/.test(year) || Number(year) < 1 || Number(year) > 9999) throw new Error('Informe um ano válido.');
    start = year.padStart(4, '0');
  } else if (type !== 'parameters' && !start) throw new Error('Informe o mês de referência.');
  let masterPassword = null;
  if (parameters.statementPassword) {
    masterPassword = await passwordPrompt('Proteger exportação', 'Crie uma senha mestra para proteger a senha do extrato neste arquivo. O destinatário precisará dela para importar.', true);
    if (masterPassword === null) return;
  }
  if (await window.api.exportData(type, start, masterPassword)) {
    $('#data-export-dialog').close();
    await message('Exportação concluída', 'O arquivo JSON foi salvo.');
  }
}));
async function importData() {
  let result, prepared = false;
  try {
    const pending = await window.api.prepareImport();
    if (!pending) return;
    prepared = true;
    let masterPassword = null;
    if (pending.needsPassword) {
      masterPassword = await passwordPrompt('Importar senha do extrato', 'Informe a senha mestra definida na exportação.');
      if (masterPassword === null) return;
    }
    result = await window.api.confirmImport(masterPassword);
    prepared = false;
  }
  finally {
    if (prepared) await window.api.cancelImport();
    const loaded = await window.api.loadParameters(); parameters = loaded.data;
    await load(month);
  }
  if (result) await message('Importação concluída', `Dados importados. Cópias de segurança: ${result.backup}`);
}
$('#export-data').onclick = openDataExport;
$('#import-data').onclick = run(importData);
const annualMonths = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
let annualType = '', annualReport = null, annualRequest = 0;
function annualTable(title, rows, average = false) {
  const totals = Array.from({ length: 12 }, (_, i) => rows.reduce((sum, row) => sum + row.months[i], 0));
  const total = totals.reduce((sum, value) => sum + value, 0);
  const averageTotal = annualReport.expenseMonthCount ? total / annualReport.expenseMonthCount : null;
  const cells = values => values.map(value => `<td class="right">${value == null || value === 0 ? '—' : money(value)}</td>`).join('');
  return `<section class="form-container"><h3>${title}</h3><div class="table-wrap"><table class="annual-table"><thead><tr><th>Descrição</th>${annualMonths.map(m => `<th class="right">${m}</th>`).join('')}<th class="right">Total</th>${average ? '<th class="right">Média mensal</th>' : ''}</tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.name)}</td>${cells([...row.months, row.total, ...(average ? [row.average] : [])])}</tr>`).join('')}<tr class="annual-total"><td>Total</td>${cells([...totals, total, ...(average ? [averageTotal] : [])])}</tr></tbody></table></div></section>`;
}
function renderAnnual() {
  if (!annualReport) return;
  if (annualType === 'income') {
    $('#annual-content').innerHTML = annualTable('Taxas de manutenção por mês de referência', annualReport.maintenanceRows) +
      annualTable('Outras receitas por mês de lançamento', annualReport.incomeRows) +
      '<p class="hint">Taxas antigas sem referência utilizam o mês do lançamento. Pagamentos sem congregação aparecem em linha própria.</p>';
  } else {
    const r = annualReport;
    const warning = r.missingPublishers && r.publisherOverride == null ? `<p class="warning">${r.missingPublishers} congregação(ões) sem quantidade de publicadores informada. Informe o total acima ou atualize os parâmetros.</p>` : !r.publishers ? '<p class="warning">Informe um total de publicadores maior que zero para calcular o custo.</p>' : '';
    $('#annual-content').innerHTML = annualTable('Despesas por mês de lançamento', r.expenseRows, true) +
      `<section class="form-container"><h3>Custo mensal por publicador</h3><p>Meses com despesas: ${r.expenseMonthCount} · Publicadores ativos: ${r.publishers}</p><p>Média mensal: ${r.average == null ? 'Indisponível' : money(r.average)} · Média ajustada: ${r.adjusted == null ? 'Indisponível' : money(r.adjusted)}</p><strong>Custo por publicador: ${r.perPublisher == null ? 'Indisponível' : money(r.perPublisher)}</strong>${warning}</section>`;
  }
}
function annualInputs() {
  const yearText = $('#annual-year').value.trim(), adjustmentText = $('#annual-adjustment').value.trim();
  const year = Number(yearText), adjustment = annualType === 'expense' ? Number(adjustmentText) : 0;
  if (!/^\d{1,4}$/.test(yearText) || !Number.isInteger(year) || year < 1 || year > 9999) throw new Error('Informe um ano válido.');
  if (annualType === 'expense' && (!adjustmentText || !Number.isFinite(adjustment) || adjustment < -100 || adjustment > 10000)) throw new Error('Informe um percentual de ajuste entre -100 e 10000.');
  const text = $('#annual-publishers').value.trim();
  const publishers = annualType === 'expense' && text ? Number(text) : null;
  if (publishers !== null && (!/^\d+$/.test(text) || !Number.isSafeInteger(publishers))) throw new Error('Informe uma quantidade válida de publicadores.');
  return { year, adjustment, publishers };
}
async function refreshAnnual() {
  const { year, adjustment } = annualInputs(), request = ++annualRequest, type = annualType;
  annualReport = null;
  $('#annual-export').disabled = true;
  $('#annual-content').innerHTML = '<p>Carregando análise...</p>';
  try {
    const report = await window.api.annualAnalysis(year, adjustment);
    if (request !== annualRequest || type !== annualType || !$('#annual-dialog').open) return;
    annualReport = report;
    $('#annual-publishers').value = report.missingPublishers ? '' : String(report.registeredPublishers);
    $('#annual-publishers-info').textContent = `Soma cadastrada: ${report.registeredPublishers}. Congregações sem quantidade: ${report.missingPublishers}. O valor informado aqui vale somente para esta análise.`;
    updateAnnualAdjustment();
  } catch (error) {
    if (request === annualRequest) $('#annual-content').innerHTML = '<p class="warning">Não foi possível carregar a análise.</p>';
    throw error;
  }
}
async function openAnnual(type) {
  annualType = type;
  $('#annual-title').textContent = `Análise de ${type === 'income' ? 'Receitas' : 'Despesas'}`;
  $('#annual-year').value = String(today.getFullYear());
  $('#annual-adjustment').value = '0';
  $('#annual-publishers').value = '';
  $('#annual-adjustment-label').hidden = type !== 'expense';
  $('#annual-publishers-section').hidden = type !== 'expense';
  $('#annual-dialog').showModal();
  await refreshAnnual();
}
$('#annual-dialog').addEventListener('close', () => { annualRequest++; annualReport = null; });
$('#annual-year').addEventListener('input', () => { annualRequest++; annualReport = null; $('#annual-export').disabled = true; $('#annual-content').innerHTML = '<p>Clique em Consultar para carregar o ano escolhido.</p>'; });
function updateAnnualAdjustment() {
  if (!annualReport) return;
  try {
    const { adjustment, publishers } = annualInputs();
    annualReport.adjustment = adjustment;
    annualReport.publisherOverride = publishers;
    annualReport.publishers = publishers ?? annualReport.registeredPublishers;
    annualReport.adjusted = annualReport.average == null ? null : annualReport.average * (1 + adjustment / 100);
    annualReport.perPublisher = annualReport.adjusted == null || !annualReport.publishers || (publishers === null && annualReport.missingPublishers) ? null : annualReport.adjusted / annualReport.publishers;
    $('#annual-export').disabled = false;
    renderAnnual();
  } catch {
    $('#annual-export').disabled = true;
    $('#annual-content').innerHTML = '<p class="warning">Informe um percentual de ajuste válido.</p>';
  }
}
$('#annual-adjustment').addEventListener('input', updateAnnualAdjustment);
$('#annual-publishers').addEventListener('input', updateAnnualAdjustment);
$('#annual-refresh').onclick = run(refreshAnnual);
$('#annual-export').onclick = run(async () => {
  const { year, adjustment, publishers } = annualInputs();
  if (!annualReport || annualReport.year !== year || annualReport.adjustment !== adjustment) throw new Error('Consulte a análise antes de exportar.');
  if (await window.api.exportAnnual(year, annualType, adjustment, publishers)) await message('Exportação concluída', 'A planilha Excel foi salva.');
});
window.api.onMenu(action => {
  if (!data || document.querySelector('dialog[open]')) return;
  if (action === 'parameters') run(openParameters)();
  if (action === 'balances') openBalances();
  if (action === 'entry') openEntry();
  if (action === 'export-data') openDataExport();
  if (action === 'import-data') run(importData)();
  if (action === 'annual-income') run(() => openAnnual('income'))();
  if (action === 'annual-expense') run(() => openAnnual('expense'))();
});
(async () => {
  try {
    const result = await window.api.loadParameters(); parameters = result.data;
    await load(currentMonth);
    if (!result.exists) {
      for (const key of ['congregation', 'city', 'state', 'address']) parameters[key] = data[key] || '';
      await window.api.saveParameters(parameters); render();
    }
    window.api.initialized();
  } catch (error) {
    window.api.initialized();
    await message('Não foi possível concluir', error.message);
  }
})();
