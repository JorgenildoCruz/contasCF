const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { blank, blankParameters, loadParameters, saveParameters } = require('../lib/storage');

async function renderer(api = {}) {
  const nodes = new Map(), revoked = [], blobs = [], errors = [];
  function node() {
    return {
      value: '', dataset: {}, hidden: false, disabled: false, innerHTML: '',
      listeners: {}, children: [], open: false,
      elements: new Proxy({}, { get(target, key) { return target[key] ||= node(); } }),
      addEventListener(name, listener) { this.listeners[name] = listener; },
      querySelectorAll() { return []; },
      replaceChildren(...children) { this.children = children; },
      insertAdjacentHTML(_where, html) { this.innerHTML += html; },
      showModal() { this.open = true; },
      close() { this.open = false; this.listeners.close?.(); }
    };
  }
  const get = selector => {
    if (!nodes.has(selector)) nodes.set(selector, node());
    return nodes.get(selector);
  };
  const context = vm.createContext({
    document: { querySelector: get, querySelectorAll: () => [], createElement: tag => ({ tag }) },
    window: { api: { loadParameters: () => new Promise(() => {}), onMenu() {}, inspectPdf: async () => ({ needsPassword:false }), ...api } },
    crypto: { randomUUID }, structuredClone, Blob, atob,
    URL: {
      createObjectURL(blob) { blobs.push(blob); return `blob:test-${blobs.length}`; },
      revokeObjectURL(url) { revoked.push(url); }
    },
    entryOrdering: { sortEntries: entries => entries },
    receiptMath: require('../renderer/receipt-math'),
    reportError: error => errors.push(error)
  });
  vm.runInContext(await fs.readFile(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8'), context);
  vm.runInContext('globalThis.originalRender = render; render = () => {}; message = async (_title, text) => { reportError(text); return true; };', context);
  context.initialParameters = blankParameters();
  context.initialParameters.congregation = 'Comissão salva';
  vm.runInContext('parameters = structuredClone(initialParameters); openParameters();', context);
  return {
    get, context, revoked, blobs, errors,
    evaluate: code => vm.runInContext(code, context),
    async submit(selector) {
      const form = get(selector);
      await form.listeners.submit({ preventDefault() {}, currentTarget: form });
    }
  };
}

test('pasta de relatórios acompanha o mês e abre apenas a pasta selecionada', async () => {
  const opened = [];
  const ui = await renderer({
    load: async () => ({ data: blank() }),
    reportFolderExists: async selected => selected === '2026-12',
    openReportFolder: async selected => opened.push(selected)
  });
  await ui.evaluate("load('2026-12')");
  assert.equal(ui.get('#open-report-folder').hidden, false);
  await ui.get('#open-report-folder').onclick();
  assert.deepEqual(opened, ['2026-12']);
  await ui.evaluate("load('2027-01')");
  assert.equal(ui.get('#open-report-folder').hidden, true);
});

test('salvar e editar classificação persiste JSON sem salvar identificação em edição', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'contascf-renderer-'));
  try {
    const ui = await renderer({ saveParameters: next => saveParameters(root, next) });
    ui.get('#parameters-form').elements.congregation.value = 'Identificação não salva';
    ui.evaluate("openCategory('income')");
    const fields = ui.get('#category-form').elements;
    fields.description.value = 'Donativos';
    fields.letter.value = 'D';
    await ui.submit('#category-form');
    let stored = (await loadParameters(root)).data;
    assert.equal(stored.congregation, 'Comissão salva');
    assert.equal(stored.categories.income[0].description, 'Donativos');
    const categoryId = stored.categories.income[0].id;
    ui.context.categoryId = categoryId;
    ui.evaluate("openCategory('income', categoryId)");
    fields.description.value = 'Receita mensal';
    fields.letter.value = 'R';
    await ui.submit('#category-form');
    ui.get('#parameters-dialog').close();
    stored = (await loadParameters(root)).data;
    assert.equal(stored.categories.income.length, 1);
    assert.equal(stored.categories.income[0].id, categoryId);
    assert.equal(stored.categories.income[0].letter, 'R');
    assert.equal(stored.congregation, 'Comissão salva');
    ui.evaluate('openParameters()');
    assert.match(ui.get('#income-categories').innerHTML, /Receita mensal/);
    assert.deepEqual(ui.errors, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('falha ao persistir mantém classificação e diálogo sem confirmar sucesso', async () => {
  const ui = await renderer({ saveParameters: async () => { throw new Error('Falha de escrita'); } });
  ui.evaluate("openCategory('expense')");
  ui.get('#category-form').elements.description.value = 'Manutenção';
  ui.get('#category-form').elements.letter.value = 'M';
  await ui.submit('#category-form');
  assert.equal(ui.evaluate('parameters.categories.expense.length'), 0);
  assert.equal(ui.evaluate('parameterDraft.categories.expense.length'), 0);
  assert.equal(ui.get('#category-dialog').open, true);
  assert.equal(ui.evaluate('savingCategories'), false);
  assert.deepEqual(ui.errors, ['Falha de escrita']);
});

test('excluir classificação persiste imediatamente e preserva identificação', async () => {
  let saved;
  const ui = await renderer({ saveParameters: async next => { saved = structuredClone(next); } });
  ui.evaluate("parameters.categories.expense.push({ id: 'c1', description: 'Limpeza', letter: 'L' }); openParameters()");
  ui.get('#parameters-form').elements.city.value = 'Cidade não salva';
  const button = { dataset: { deleteCategory: 'expense', id: 'c1' } };
  await ui.get('#parameters-form').listeners.click({ target: { closest: () => button } });
  assert.equal(saved.categories.expense.length, 0);
  assert.equal(saved.city, '');
  assert.equal(ui.evaluate('parameterDraft.categories.expense.length'), 0);
});

test('visualização PDF e imagem baixa original e libera URLs ao substituir e fechar', async () => {
  const downloaded = [];
  const ui = await renderer({ saveAttachment: async attachment => downloaded.push(attachment) });
  ui.context.pdf = { name: 'documento.PDF', data: Buffer.from('%PDF-1.7').toString('base64') };
  ui.context.image = { name: 'nota.png', data: Buffer.from('imagem').toString('base64') };
  ui.evaluate('showAttachmentPreview(pdf)');
  assert.equal(ui.get('#attachment-preview-content').children[0].tag, 'iframe');
  assert.equal(ui.blobs[0].type, 'application/pdf');
  assert.equal(await ui.blobs[0].text(), '%PDF-1.7');
  await ui.get('#attachment-preview-download').onclick();
  assert.equal(downloaded[0].name, 'documento.PDF');
  ui.evaluate('showAttachmentPreview(image)');
  assert.equal(ui.get('#attachment-preview-content').children[0].tag, 'img');
  assert.equal(ui.blobs[1].type, 'image/png');
  assert.deepEqual(ui.revoked, ['blob:test-1']);
  ui.get('#attachment-preview-dialog').close();
  assert.deepEqual(ui.revoked, ['blob:test-1', 'blob:test-2']);
  assert.equal(ui.get('#attachment-preview-content').children.length, 0);
  assert.equal(ui.evaluate('previewAttachment'), null);
  assert.throws(() => ui.evaluate("showAttachmentPreview({ name: 'arquivo.html', data: 'YQ==' })"), /Não é possível/);
});

test('documento e cada nota oferecem visualizar e baixar, mesmo antes de salvar', async () => {
  const ui = await renderer();
  ui.evaluate("draft = { attachment: null, receipts: [] }; renderDraft()");
  assert.equal(ui.get('#entry-preview').hidden, true);
  ui.evaluate("draft.attachment = { name: 'doc.pdf', data: 'YQ==' }; draft.receipts.push({ attachment: draft.attachment, amountText: '0,00' }); renderDraft()");
  assert.equal(ui.get('#entry-preview').hidden, false);
  assert.equal(ui.get('#entry-download').hidden, false);
  assert.match(ui.get('#receipts').innerHTML, /data-receipt-action="preview"/);
  assert.match(ui.get('#receipts').innerHTML, /data-receipt-action="download"/);
  await ui.get('#entry-preview').onclick();
  assert.equal(ui.get('#attachment-preview-dialog').open, true);
  ui.get('#attachment-preview-dialog').close();
  const button = { dataset: { receiptAction: 'preview' }, closest: () => ({ dataset: { receipt: '0' } }) };
  await ui.get('#receipts').listeners.click({ target: { closest: () => button } });
  assert.equal(ui.get('#attachment-preview-dialog').open, true);
});

test('classificações são apresentadas em ordem crescente sem alterar seus IDs ou ordem salva', async () => {
  const ui = await renderer();
  ui.evaluate(`
    for (const type of ['income', 'expense']) {
      parameterDraft.categories[type] = [
        { id: 'z', description: 'Zeladoria', letter: 'Z' },
        { id: 'b', description: 'benefícios', letter: 'B' },
        { id: 'a', description: 'Água', letter: 'A' }
      ];
    }
    renderCategories();
  `);
  for (const type of ['income', 'expense']) {
    const html = ui.get(`#${type}-categories`).innerHTML;
    assert.ok(html.indexOf('Água') < html.indexOf('benefícios'));
    assert.ok(html.indexOf('benefícios') < html.indexOf('Zeladoria'));
    assert.match(html, /data-id="a"/);
    assert.equal(ui.evaluate(`parameterDraft.categories.${type}[0].id`), 'z');
  }
});

test('bandeira identifica anexos ausentes e valores divergentes; check identifica documentação conferida', async () => {
  const ui = await renderer();
  const file = { name: 'doc.pdf', data: 'YQ==' };
  const cases = [
    { entry: { amount: 100, receipts: [] }, complete: false, state: 'pending', reason: 'Nenhum documento' },
    { entry: { amount: 100, attachment: file, receipts: [] }, complete: true },
    { entry: { amount: 100, receipts: [{ amount: 100, attachment: file }] }, complete: true },
    { entry: { amount: 100, attachment: file, receipts: [{ amount: 100 }] }, complete: false, state: 'partial', reason: 'sem arquivo' },
    { entry: { amount: 100, receipts: [{ amount: 100 }] }, complete: false, state: 'partial', reason: 'Nenhum documento' },
    { entry: { amount: 100, receipts: [{ amount: 90, attachment: file }] }, complete: false, state: 'partial', reason: 'Soma dos comprovantes' },
    { entry: { amount: 100, receipts: [{ amount: 40, attachment: file }, { amount: 60, attachment: file }] }, complete: true },
    { entry: { amount: 100, attachment: {}, receipts: [] }, complete: false, reason: 'Nenhum documento' }
  ];
  for (const type of ['income', 'expense', 'transfer']) {
    for (const item of cases) {
      ui.context.entry = { ...item.entry, type };
      const status = ui.evaluate('entryDocumentStatus(entry)');
      assert.equal(status.complete, item.complete);
      if (item.reason) assert.ok(status.description.includes(item.reason));
      const html = ui.evaluate('entryStatusIcon(entry)');
      assert.ok(html.includes(`status-${item.state || (item.complete ? 'complete' : 'pending')}`));
      assert.ok(html.includes('role="img"'));
      assert.ok(html.includes('aria-label='));
      assert.ok(html.includes('title='));
    }
  }
});

test('lançamentos são apresentados em cards por tipo com dados e ações preservados', async () => {
  const ui = await renderer();
  ui.context.testData = blank();
  ui.context.testData.entries = [
    { id: 'i', type: 'income', date: '2026-12-01', document: '1', description: 'Doação <A>', category: 'Donativos', account: 'bank', amount: 10000, receipts: [] },
    { id: 'e', type: 'expense', date: '2026-12-02', document: '2', description: 'Compra', category: 'Material', account: 'other', amount: 5000, receipts: [{ amount: 4000, attachment: { name: 'nota.pdf', data: 'YQ==' } }] },
    { id: 't', type: 'transfer', date: '2026-12-03', document: '3', description: 'Transferência', account: 'bank', destination: 'other', amount: 2000, receipts: [] }
  ];
  ui.evaluate("data = testData; month = '2026-12'; originalRender()");
  const html = ui.get('#entries').innerHTML;
  for (const type of ['income', 'expense', 'transfer']) assert.match(html, new RegExp(`entry-card-${type}`));
  assert.match(html, /Doação &lt;A&gt;/);
  assert.match(html, /Conta bancária\/cofre → Outra/);
  assert.match(html, /Comprovantes divergentes/);
  assert.match(html, /status-pending/);
  assert.match(html, /data-action="attachments" data-id="e"/);
  for (const action of ['view', 'edit', 'receipt', 'delete']) {
    for (const id of ['i', 'e', 't']) assert.match(html, new RegExp(`data-action="${action}" data-id="${id}"`));
  }
  assert.equal(ui.get('#empty').hidden, true);
  ui.evaluate('data.entries = []; originalRender()');
  assert.equal(ui.get('#entries').innerHTML, '');
  assert.equal(ui.get('#empty').hidden, false);
});

test('lista de anexos apresenta valor e histórico de cada documento', async () => {
  const ui = await renderer();
  ui.context.testEntry = { description: 'Pagamento principal', attachment: { name: 'pagamento.pdf', data: 'YQ==' }, receipts: [
    { company: 'Fornecedor <A>', document: 'NF-2', amount: 12345, description: 'Peças <elétricas>', attachment: { name: 'nota.pdf', data: 'YQ==' },
      difference: { description: 'Frete', amount: 500, attachment: { name: 'frete.pdf', data: 'YQ==' } } }
  ] };
  ui.evaluate('showAttachments(testEntry)');
  const html = ui.get('#attachments-list').innerHTML;
  assert.match(html, /Fornecedor &lt;A&gt; · NF-2 · R\$\s*123,45/);
  assert.match(html, /<small>nota\.pdf<\/small><small>Peças &lt;elétricas&gt;<\/small>/);
  assert.match(html, /Diferença · Fornecedor &lt;A&gt; · NF-2 · R\$\s*5,00/);
  assert.match(html, /<small>frete\.pdf<\/small><small>Frete<\/small>/);
});

test('select de lançamento ordena receitas e despesas por nome e preserva a seleção por ID', async () => {
  const ui = await renderer();
  ui.evaluate(`
    for (const type of ['income', 'expense']) {
      parameters.categories[type] = [
        { id: 'z', description: 'Zeladoria', letter: 'Z' },
        { id: 'b', description: 'benefícios', letter: 'B' },
        { id: 'a', description: 'Água', letter: 'A' }
      ];
    }
  `);
  for (const type of ['income', 'expense']) {
    ui.get('#entry-type').value = type;
    ui.get('#entry-form').elements.category.value = 'b';
    ui.evaluate('toggleType()');
    const select = ui.get('#entry-form').elements.category;
    assert.ok(select.innerHTML.indexOf('Água') < select.innerHTML.indexOf('benefícios'));
    assert.ok(select.innerHTML.indexOf('benefícios') < select.innerHTML.indexOf('Zeladoria'));
    assert.equal(select.value, 'b');
    assert.equal(ui.evaluate(`parameters.categories.${type}[0].id`), 'z');
  }
  ui.get('#entry-type').value = 'transfer';
  ui.evaluate('toggleType()');
  assert.equal(ui.get('#category-label').hidden, true);
});

test('cadastro de congregação calcula sugestão e mantém campos opcionais vazios', async () => {
  let saved;
  const ui = await renderer({ saveParameters: async value => { saved = structuredClone(value); } });
  ui.get('#parameters-form').elements.maintenancePerPublisher.value = '12,50';
  ui.evaluate('openCongregation()');
  const fields = ui.get('#congregation-form').elements;
  fields.name.value = 'Garibaldi';
  fields.number.value = '897587888';
  fields.publishers.value = '42';
  fields.accountHolder.value = 'Titular';
  fields.maintenance.value = '500,00';
  fields.midweekDay.value = 'quarta'; fields.midweekTime.value = '19:30';
  fields.publishers.listeners.input();
  assert.equal(fields.suggested.value, '525,00');
  await ui.submit('#congregation-form');
  await ui.submit('#parameters-form');
  assert.equal(saved.maintenancePerPublisher, 1250);
  assert.equal(saved.congregations[0].publishers, 42);
  assert.equal(saved.congregations[0].maintenance, 50000);
  assert.equal(saved.congregations[0].midweek.time, '19:30');
  assert.equal(saved.congregations[0].weekend.time, '');
  ui.evaluate('openParameters(); openCongregation()');
  const optional = ui.get('#congregation-form').elements;
  optional.name.value = 'Outra';
  await ui.submit('#congregation-form');
  assert.equal(ui.evaluate('parameterDraft.congregations[1].publishers'), null);
  assert.equal(ui.evaluate('parameterDraft.congregations[1].maintenance'), null);
  assert.deepEqual(ui.errors, []);
});

test('receita com classificação marcada apresenta congregação e gera histórico e vínculo', async () => {
  let saved;
  const ui = await renderer({ save: async (_month, value) => { saved = structuredClone(value); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12';
    parameters.maintenancePerPublisher = 250;
    parameters.congregations = [
      { id: 'z', name: 'Zeladoria', publishers: null, maintenance: null, accountHolder: '' },
      { id: 'g', name: 'Garibaldi', publishers: 20, maintenance: 4000, accountHolder: 'Maria' }
    ];
    parameters.categories.income = [{ id: 'taxa', description: 'Taxa de Manutenção', letter: 'T', indicateCongregation: true }];
    openEntry();
  `);
  const form = ui.get('#entry-form'), f = form.elements;
  assert.ok(f.congregationId.innerHTML.indexOf('Garibaldi') < f.congregationId.innerHTML.indexOf('Zeladoria'));
  f.type.value = 'income'; ui.get('#entry-type').value = 'income';
  ui.get('#entry-type').listeners.change();
  f.category.value = 'taxa'; f.category.listeners.change();
  assert.equal(ui.get('#entry-congregation-section').hidden, false);
  f.document.value = '897587888';
  f.congregationId.value = 'g'; f.congregationId.listeners.change();
  assert.equal(f.description.value, 'Taxa de Manutenção - Garibaldi (897587888)');
  assert.match(ui.get('#entry-congregation-info').textContent, /Maria/);
  assert.match(ui.get('#entry-congregation-info').textContent, /50,00/);
  assert.match(ui.get('#entry-congregation-info').textContent, /40,00/);
  f.date.value = '2026-12-01'; f.amount.value = '40,00'; f.account.value = 'bank';
  await ui.submit('#entry-form');
  assert.equal(saved.entries[0].congregationId, 'g');
  assert.equal(saved.entries[0].congregationName, 'Garibaldi');
  assert.equal(saved.entries[0].description, 'Taxa de Manutenção - Garibaldi (897587888)');
  assert.deepEqual(ui.errors, []);
});

test('marcação da classificação persiste e lançamento antigo continua editável', async () => {
  let savedParameters, savedMonth;
  const ui = await renderer({
    saveParameters: async value => { savedParameters = structuredClone(value); },
    save: async (_month, value) => { savedMonth = structuredClone(value); }
  });
  ui.evaluate("openCategory('income')");
  const category = ui.get('#category-form').elements;
  category.description.value = 'Manutenção'; category.letter.value = 'M'; category.indicateCongregation.checked = true;
  await ui.submit('#category-form');
  assert.equal(savedParameters.categories.income[0].indicateCongregation, true);
  const entry = { id: 'old', type: 'income', date: '2026-12-01', amount: 100, account: 'bank', document: '1', category: 'Manutenção', categoryLetter: 'M', description: 'Histórico antigo', reserveUsed: 0, receipts: [] };
  ui.context.testData = blank(); ui.context.testData.entries.push(entry);
  ui.get('#entry-type').value = 'income';
  ui.evaluate("data = testData; month = '2026-12'; openEntry(0)");
  assert.equal(ui.get('#entry-form').elements.congregationId.required, false);
  await ui.submit('#entry-form');
  assert.equal(savedMonth.entries[0].description, 'Histórico antigo');
  assert.equal(savedMonth.entries[0].congregationId, undefined);
  assert.deepEqual(ui.errors, []);
});

test('taxa de manutenção persiste na classificação e no lançamento com mês de referência editável', async () => {
  let savedParameters, savedMonth;
  const ui = await renderer({
    saveParameters: async value => { savedParameters = structuredClone(value); },
    save: async (_month, value) => { savedMonth = structuredClone(value); }
  });
  ui.evaluate("openCategory('income')");
  const category = ui.get('#category-form').elements;
  category.description.value = 'Manutenção'; category.letter.value = 'M'; category.maintenanceFee.checked = true;
  await ui.submit('#category-form');
  assert.equal(savedParameters.categories.income[0].maintenanceFee, true);
  const categoryId = savedParameters.categories.income[0].id;
  ui.context.testData = blank();
  ui.get('#entry-type').value = 'income';
  ui.evaluate("data = testData; month = '2026-12'; openEntry()");
  const f = ui.get('#entry-form').elements;
  f.type.value = 'income'; f.category.value = categoryId; f.category.listeners.change();
  assert.equal(ui.get('#entry-reference-label').hidden, false);
  assert.equal(f.referenceMonth.value, '2026-12');
  f.referenceMonth.value = '2027-01';
  f.date.value = '2026-12-01'; f.amount.value = '10,00'; f.account.value = 'bank'; f.document.value = '1'; f.description.value = 'Manutenção';
  await ui.submit('#entry-form');
  assert.equal(savedMonth.entries[0].referenceMonth, '2027-01');
  assert.equal(savedMonth.entries[0].maintenanceFee, true);
  ui.evaluate('openEntry(0)');
  assert.equal(f.referenceMonth.value, '2027-01');
  assert.deepEqual(ui.errors, []);
});

test('revisão de extrato exige referência apenas em taxas selecionadas', async () => {
  let saved;
  const ui = await renderer({ save: async (_month, value) => { saved = structuredClone(value); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12'; parameters.categories.income = [{id:'m',description:'Manutenção',letter:'M',maintenanceFee:true}];
    statementDraft = { month, account:'bank', bank:'next', category:{id:'c',description:'Extratos',priority:1},
      description:'Extrato', attachment:{name:'a.pdf',data:'YQ=='},
      entries:[{date:'2026-12-01',type:'income',amount:4000,document:'123',description:'EXTRATO'}] };`);
  const reference = { value: '' }, category = { value: 'm', dataset: { statementCategory: '0' } }, referenceSection = { hidden: true };
  const list = ui.get('#statement-review-list');
  list.querySelectorAll = () => [{ checked: true, dataset: { statementIndex: '0' } }];
  list.querySelector = selector => ({
    '[data-statement-category="0"]': category, '[data-statement-reference="0"]': reference,
    '[data-statement-reference-section="0"]': referenceSection, '[data-statement-description="0"]': { value: 'Manutenção' }
  })[selector];
  list.listeners.change({ target: { closest: selector => selector === '[data-statement-category]' ? category : null } });
  assert.equal(referenceSection.hidden, false);
  await ui.submit('#statement-review-form');
  assert.equal(saved, undefined);
  assert.match(ui.errors.at(-1), /mês de referência/);
  reference.value = '2027-01';
  await ui.submit('#statement-review-form');
  assert.equal(saved.entries[0].referenceMonth, '2027-01');
  assert.equal(saved.entries[0].maintenanceFee, true);
});

test('análise permite informar publicadores e exporta parâmetros visualizados', async () => {
  let exported;
  const year = new Date().getFullYear();
  const report = { year, maintenanceRows: [], incomeRows: [], expenseRows: [{ name: 'Água', months: [10000, ...Array(11).fill(0)], total: 10000, average: 10000 }], expenseMonthCount: 1, total: 10000, average: 10000, adjustment: 0, adjusted: 10000, registeredPublishers: 10, publishers: 10, missingPublishers: 1, publisherOverride: null, perPublisher: null };
  const ui = await renderer({ annualAnalysis: async () => structuredClone(report), exportAnnual: async (...args) => { exported = args; return true; } });
  await ui.evaluate("openAnnual('expense')");
  assert.match(ui.get('#annual-content').innerHTML, /<td class="right">—<\/td>/);
  assert.match(ui.get('#annual-content').innerHTML, /100,00/);
  assert.doesNotMatch(ui.get('#annual-content').innerHTML, /R\$\s*0,00/);
  assert.equal(ui.get('#annual-publishers').value, '');
  ui.get('#annual-publishers').value = '20';
  ui.get('#annual-publishers').listeners.input();
  assert.equal(ui.evaluate('annualReport.perPublisher'), 500);
  ui.get('#annual-adjustment').value = '10';
  ui.get('#annual-adjustment').listeners.input();
  assert.equal(ui.evaluate('annualReport.perPublisher'), 550);
  await ui.get('#annual-export').onclick();
  assert.deepEqual(exported, [year, 'expense', 10, 20]);
});

test('exportação anual permite escolher ano e envia seleção para transferência', async () => {
  let exported;
  const ui = await renderer({ exportData: async (...args) => { exported = args; return true; } });
  ui.evaluate("month = '2025-12'; openDataExport()");
  assert.equal(ui.get('#data-export-year').value, '2025');
  ui.get('#data-export-type').value = 'year';
  ui.get('#data-export-type').listeners.change({ target: ui.get('#data-export-type') });
  assert.equal(ui.get('#data-export-year-label').hidden, false);
  assert.equal(ui.get('#data-export-start-label').hidden, true);
  ui.get('#data-export-year').value = '2026';
  await ui.submit('#data-export-form');
  assert.deepEqual(exported, ['year', '2026', null]);
  assert.equal(ui.get('#data-export-dialog').open, false);
});

test('emite S-24 do comprovante e da diferença antes de salvar e preserva anexo ao editar', async () => {
  const issued = [];
  const attachment = { name: 'assinado.pdf', data: 'YQ==' };
  const ui = await renderer({
    receipt: async (month, value) => { issued.push({ month, ...value }); return 'recibo.pdf'; },
    open: async () => {},
    pickAttachment: async () => attachment
  });
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; openEntry()");
  ui.get('#add-receipt').onclick();
  ui.evaluate("Object.assign(draft.receipts[0], { company: 'Empresa', document: 'NF', date: '2026-12-01', description: 'Material', amountText: '100,00' }); renderDraft()");
  const click = async action => {
    const button = { dataset: { receiptAction: action }, closest: () => ({ dataset: { receipt: '0' } }) };
    await ui.get('#receipts').listeners.click({ target: { closest: () => button } });
  };
  assert.match(ui.get('#receipts').innerHTML, /data-receipt-action="issue"/);
  await click('issue');
  assert.equal(ui.get('#receipt-form').elements.amount.readOnly, true);
  await ui.submit('#receipt-form');
  assert.equal(issued[0].amount, 10000);
  assert.equal(issued[0].document, 'NF');
  await ui.get('#receipts').listeners.change({ target: { checked: true, hasAttribute: () => true, closest: () => ({ dataset: { receipt: '0' } }) } });
  await click('difference');
  ui.get('#difference-form').elements.description.value = 'Desconto';
  ui.get('#difference-form').elements.amount.value = '-10,00';
  await ui.submit('#difference-form');
  await click('issue-difference');
  await ui.submit('#receipt-form');
  assert.equal(issued[1].amount, 1000);
  assert.equal(issued[1].description, 'Redução - Desconto');
  await click('attach-difference');
  await click('difference');
  await ui.submit('#difference-form');
  assert.equal(ui.evaluate('draft.receipts[0].difference.attachment.name'), 'assinado.pdf');
  ui.get('#entry-form').elements.amount.value = '90,00';
  ui.evaluate('updateDifference()');
  assert.match(ui.get('#receipt-difference').textContent, /90,00/);
  ui.context.testEntry = { amount: 9000, receipts: [{ amount: 10000, attachment, difference: { description: 'Desconto', amount: -1000, attachment } }] };
  assert.equal(ui.evaluate('entryDocumentStatus(testEntry).complete'), true);
  ui.evaluate('testEntry.receipts[0].difference.attachment = null');
  assert.match(ui.evaluate('entryDocumentStatus(testEntry).description'), /Diferença sem recibo/);
});

test('recusa diferença inválida e cancelamento preserva dados', async () => {
  const ui = await renderer();
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; openEntry(); draft.receipts.push({ id: 'r', amountText: '10,00', hasDifference: true, difference: { description: 'Taxa', amount: 100, attachment: { name: 'a.pdf', data: 'YQ==' } } }); renderDraft()");
  const button = { dataset: { receiptAction: 'difference' }, closest: () => ({ dataset: { receipt: '0' } }) };
  await ui.get('#receipts').listeners.click({ target: { closest: () => button } });
  ui.get('#difference-form').elements.amount.value = '-11,00';
  await ui.submit('#difference-form');
  assert.match(ui.errors.at(-1), /negativo/);
  assert.equal(ui.evaluate('draft.receipts[0].difference.amount'), 100);
  ui.evaluate('message = async () => false');
  const checkbox = { checked: false, hasAttribute: () => true, closest: () => ({ dataset: { receipt: '0' } }) };
  await ui.get('#receipts').listeners.change({ target: checkbox });
  assert.equal(checkbox.checked, true);
  assert.equal(ui.evaluate('draft.receipts[0].difference.attachment.name'), 'a.pdf');
});

test('salva e reabre acréscimos e reduções com arquivos próprios', async () => {
  let saved;
  const { validateMonth } = require('../lib/accounting');
  const ui = await renderer({ save: async (month, data) => { validateMonth(month, data); saved = structuredClone(data); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12';
    parameters.categories.expense = [{ id: 'm', description: 'Material', letter: 'M' }];
    openEntry();
    draft.receipts.push(
      { id: 'a', company: 'Empresa', document: '1', date: '2026-12-01', description: 'Material', amountText: '100,00', attachment: { name: 'nota.pdf', data: 'YQ==' }, hasDifference: true, difference: { description: 'Frete', amount: 2000, attachment: { name: 'frete.pdf', data: 'YQ==' } } },
      { id: 'b', company: 'Empresa', document: '2', date: '2026-12-01', description: 'Peça', amountText: '50,00', attachment: { name: 'nota2.pdf', data: 'YQ==' }, hasDifference: true, difference: { description: 'Desconto', amount: -1000 } }
    );
    renderDraft();`);
  const f = ui.get('#entry-form').elements;
  f.category.value = 'm'; f.date.value = '2026-12-01'; f.amount.value = '160,00';
  f.document.value = 'PAG'; f.description.value = 'Pagamento'; f.account.value = 'bank';
  await ui.submit('#entry-form');
  assert.equal(saved.entries[0].receipts[0].difference.amount, 2000);
  assert.equal(saved.entries[0].receipts[1].difference.amount, -1000);
  assert.equal(saved.entries[0].receipts[0].difference.attachment.name, 'frete.pdf');
  assert.equal(saved.entries[0].receipts[0].hasDifference, undefined);
  ui.evaluate('openEntry(0)');
  assert.equal(ui.evaluate('draft.receipts[0].hasDifference'), true);
  assert.match(ui.get('#receipts').innerHTML, /frete\.pdf/);
  assert.deepEqual(ui.errors, []);
});

test('importação revisa duplicados e grava extrato e movimentos selecionados juntos', async () => {
  const { validateMonth } = require('../lib/accounting');
  let saved, calls = 0;
  const attachment = { name: 'extrato.pdf', data: 'YWJj' };
  const entries = [
    { date: '2026-12-01', type: 'income', amount: 100, document: '1', description: 'Receita' },
    { date: '2026-12-02', type: 'expense', amount: 200, document: '2', description: 'PAGAMENTO DE ÁGUA' },
    { date: '2026-12-02', type: 'expense', amount: 200, document: '2', description: 'Despesa repetida' }
  ];
  const ui = await renderer({
    pickAttachment: async () => attachment,
    readStatement: async (_file, password, selected, bank) => { assert.equal(password, 'segredo'); assert.equal(selected, '2026-12'); assert.equal(bank, 'next'); return { entries, attachment }; },
    save: async (selected, data) => { calls++; validateMonth(selected, data); saved = structuredClone(data); }
  });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12';
    parameters.categories.income = [{id:'i',description:'Outras receitas',letter:'R'}];
    parameters.categories.expense = [{id:'e',description:'Outras despesas',letter:'D'}, {id:'m',description:'Manutenção',letter:'M'}];
    parameters.documentCategories = [{id:'c',description:'Extratos',priority:2}];
    data.entries.push({id:'old',date:'2026-12-01',type:'expense',amount:100,document:' 1 ',description:'Existente',account:'other',category:'Outras despesas',receipts:[]});`);
  await ui.get('#read-statement').onclick();
  assert.equal(ui.get('#statement-month').textContent, '12/2026');
  await ui.get('#statement-pick').onclick();
  const f = ui.get('#statement-form').elements;
  f.password.value = 'segredo'; f.income.value = 'i'; f.expense.value = 'e';
  f.documentCategory.value = 'c'; f.account.value = 'bank'; f.description.value = 'Extrato dezembro';
  await ui.submit('#statement-form');
  assert.equal(f.password.value, '');
  assert.match(ui.get('#statement-review-list').innerHTML, /Possível duplicado.*Existente/);
  assert.match(ui.get('#statement-review-list').innerHTML, /Possível duplicado.*PAGAMENTO DE ÁGUA/);
  assert.match(ui.get('#statement-review-list').innerHTML, /data-statement-index="0">/);
  assert.match(ui.get('#statement-review-list').innerHTML, /data-statement-index="1" checked>/);
  assert.match(ui.get('#statement-review-list').innerHTML, /data-statement-index="2">/);
  assert.match(ui.get('#statement-review-list').innerHTML, /Histórico do extrato: PAGAMENTO DE ÁGUA/);
  assert.match(ui.get('#statement-review-list').innerHTML, /data-statement-description="1" value="Pagamento de Água"/);
  assert.match(ui.get('#statement-review-list').innerHTML, /value="e" selected/);
  assert.match(ui.get('#statement-review-list').innerHTML, /Banco: Next/);
  assert.equal(calls, 0);
  ui.get('#statement-review-list').querySelectorAll = () => [
    { checked: false, dataset: { statementIndex: '0' } },
    { checked: true, dataset: { statementIndex: '1' } },
    { checked: true, dataset: { statementIndex: '2' } }
  ];
  ui.get('#statement-review-list').querySelector = selector => ({
    '[data-statement-category="1"]': { value: 'm' },
    '[data-statement-description="1"]': { value: '  REPARO DE ÁGUA  ' },
    '[data-statement-category="2"]': { value: 'e' },
    '[data-statement-description="2"]': { value: 'Despesa repetida' }
  })[selector];
  await ui.submit('#statement-review-form');
  assert.equal(calls, 1);
  assert.equal(saved.entries.length, 3);
  assert.equal(saved.entries[1].account, 'bank');
  assert.equal(saved.entries[1].category, 'Manutenção');
  assert.equal(saved.entries[1].categoryId, 'm');
  assert.equal(saved.entries[1].categoryLetter, 'M');
  assert.equal(saved.entries[1].description, 'Reparo de Água');
  assert.equal(saved.entries[2].category, 'Outras despesas');
  assert.equal(saved.documents[0].category, 'Extratos');
  assert.equal(saved.documents[0].bank, 'next');
  assert.equal(saved.documents[0].attachment.data, attachment.data);
  assert.equal(JSON.stringify(saved).includes('segredo'), false);
});

test('possível duplicidade depende apenas de data, documento e valor', async () => {
  const ui = await renderer();
  ui.context.candidate = { date: '2026-12-01', amount: 100, document: ' AbC ', type: 'income', account: 'bank', description: 'Novo histórico' };
  ui.context.records = [
    { date: '2026-12-01', amount: 100, document: 'abc', type: 'expense', account: 'other', description: 'Histórico alterado' },
    { date: '2026-12-02', amount: 100, document: 'abc' },
    { date: '2026-12-01', amount: 101, document: 'abc' },
    { date: '2026-12-01', amount: 100, document: 'outro' }
  ];
  assert.equal(ui.evaluate('statementDuplicates(candidate, records).length'), 1);
  assert.equal(ui.evaluate('statementDuplicates(candidate, records)[0].description'), 'Histórico alterado');
});

test('histórico manual em maiúsculas é normalizado ao salvar; texto misto é preservado', async () => {
  const saved = [];
  const { validateMonth } = require('../lib/accounting');
  const ui = await renderer({ save: async (month, next) => { validateMonth(month, next); saved.push(structuredClone(next)); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12'; parameters.categories.expense = [{id:'e',description:'Despesas',letter:'D'}]; openEntry()`);
  const f = ui.get('#entry-form').elements;
  f.category.value = 'e'; f.date.value = '2026-12-01'; f.amount.value = '10,00';
  f.document.value = 'PIX'; f.account.value = 'bank';
  f.description.value = 'PAGAMENTO DE ÁGUA E LUZ - E123ABC';
  await ui.submit('#entry-form');
  assert.equal(saved[0].entries[0].description, 'Pagamento de Água e Luz - E123ABC');
  ui.evaluate('openEntry(0)');
  f.category.value = 'e'; f.description.value = 'Pagamento de energia PIX';
  await ui.submit('#entry-form');
  assert.equal(saved[1].entries[0].description, 'Pagamento de energia PIX');
});

test('capitalização preserva acentos, números e identificadores', async () => {
  const ui = await renderer();
  assert.equal(ui.evaluate("capitalizedHistory('617-RENDIMENTOS DE APLICAÇÃO (E000ABC) PARA MANUTENÇÃO')"), '617-Rendimentos de Aplicação (E000ABC) para Manutenção');
  assert.equal(ui.evaluate("normalizeTypedHistory('COMPRA COM CARTÃO E TAXAS')"), 'Compra com Cartão e Taxas');
  assert.equal(ui.evaluate("normalizeTypedHistory('Conta mista com PIX')"), 'Conta mista com PIX');
  assert.equal(ui.evaluate("normalizeTypedHistory('123456')"), '123456');
});

test('erro de leitura do extrato apresenta mensagem sem prefixo interno do Electron', async () => {
  const ui = await renderer({
    pickAttachment: async () => ({ name: 'extrato.pdf', data: 'YWJj' }),
    readStatement: async () => { throw new Error("Error invoking remote method 'statement:read': Error: Nenhuma movimentação encontrada para 09/2026. Foram encontradas movimentações em: 10/2026."); }
  });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-09';
    parameters.categories.income = [{id:'i',description:'Receita',letter:'R'}];
    parameters.categories.expense = [{id:'e',description:'Despesa',letter:'D'}];
    parameters.documentCategories = [{id:'c',description:'Extratos',priority:1}]`);
  await ui.get('#read-statement').onclick(); await ui.get('#statement-pick').onclick();
  const f = ui.get('#statement-form').elements;
  f.income.value = 'i'; f.expense.value = 'e'; f.documentCategory.value = 'c'; f.account.value = 'bank'; f.description.value = 'Extrato'; f.password.value = 'senha';
  await ui.submit('#statement-form');
  assert.equal(f.password.value, '');
  assert.equal(ui.errors.at(-1), 'Nenhuma movimentação encontrada para 09/2026. Foram encontradas movimentações em: 10/2026.');
  assert.equal(ui.get('#statement-dialog').open, true);
  assert.equal(ui.evaluate('data.entries.length'), 0);
});

test('cancelamento e erro de gravação não alteram movimentos ou documentos', async () => {
  const ui = await renderer({ save: async () => { throw new Error('Falha ao gravar'); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12'; statementDraft = {
    month, account:'bank', income:{id:'i',description:'Receitas',letter:'R'},
    expense:{id:'e',description:'Despesas',letter:'D'},
    category:{id:'c',description:'Extratos',priority:1}, description:'Extrato',
    entries:[{date:'2026-12-01',type:'income',amount:100,document:'1',description:'Doação'}],
    attachment:{name:'extrato.pdf',data:'YWJj'} };
    parameters.categories.income = [{id:'i',description:'Receitas',letter:'R'}];`);
  ui.get('#statement-review-list').querySelectorAll = () => [{ checked: true, dataset: { statementIndex: '0' } }];
  ui.get('#statement-review-list').querySelector = selector => selector.includes('category') ? { value: 'i' } : { value: 'Doação' };
  await ui.submit('#statement-review-form');
  assert.equal(ui.evaluate('data.entries.length'), 0);
  assert.equal(ui.evaluate('data.documents.length'), 0);
  assert.match(ui.errors.at(-1), /Falha ao gravar/);
  ui.get('#statement-review-dialog').close();
  assert.equal(ui.evaluate('statementDraft'), null);
});

test('valida categoria do tipo e histórico somente nos lançamentos selecionados', async () => {
  let saved;
  const ui = await renderer({ save: async (_month, next) => { saved = structuredClone(next); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12';
    parameters.categories.income = [{id:'i',description:'Receita',letter:'R'}];
    parameters.categories.expense = [{id:'e',description:'Despesa',letter:'D'}];
    statementDraft = { month, account:'bank', bank:'next', category:{id:'c',description:'Extratos',priority:1},
      description:'Extrato', attachment:{name:'a.pdf',data:'YQ=='},
      entries:[{date:'2026-12-01',type:'income',amount:100,document:'1',description:'Original'},
        {date:'2026-12-01',type:'expense',amount:200,document:'2',description:'Ignorado'}] };`);
  ui.get('#statement-review-list').querySelectorAll = () => [
    { checked: true, dataset: { statementIndex:'0' } },
    { checked: false, dataset: { statementIndex:'1' } }
  ];
  const category = { value:'e' }, description = { value:'Editado' };
  ui.get('#statement-review-list').querySelector = selector => selector.includes('category') ? category : description;
  await ui.submit('#statement-review-form');
  assert.match(ui.errors.at(-1), /classificação e o histórico/);
  assert.equal(saved, undefined);
  category.value = 'i'; description.value = '  ';
  await ui.submit('#statement-review-form');
  assert.equal(saved, undefined);
  description.value = 'Editado';
  await ui.submit('#statement-review-form');
  assert.equal(saved.entries.length, 1);
  assert.equal(saved.entries[0].description, 'Editado');
});

test('revisão sugere histórico e vincula congregação ao reclassificar receita', async () => {
  let saved;
  const ui = await renderer({ save: async (_month, next) => { saved = structuredClone(next); } });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12'; parameters.maintenancePerPublisher = 250;
    parameters.congregations = [{id:'z',name:'Zeladoria',publishers:null,maintenance:null,accountHolder:''},
      {id:'g',name:'Garibaldi',publishers:20,maintenance:4000,accountHolder:'Maria'}];
    parameters.categories.income = [{id:'i',description:'Receita',letter:'R'},
      {id:'t',description:'Taxa de Manutenção',letter:'T',indicateCongregation:true}];
    statementDraft = { month, account:'bank', bank:'next', category:{id:'c',description:'Extratos',priority:1},
      description:'Extrato', attachment:{name:'a.pdf',data:'YQ=='},
      entries:[{date:'2026-12-01',type:'income',amount:4000,document:'123',description:'EXTRATO'}] };`);
  assert.ok(ui.evaluate('congregationOptions()').indexOf('Garibaldi') < ui.evaluate('congregationOptions()').indexOf('Zeladoria'));
  const category = { value:'t', dataset:{statementCategory:'0'} }, congregation = { value:'', dataset:{statementCongregation:'0'} };
  const section = { hidden:true }, info = { textContent:'' }, description = { value:'Editado anteriormente' };
  const list = ui.get('#statement-review-list');
  list.querySelectorAll = () => [{ checked:true, dataset:{statementIndex:'0'} }];
  list.querySelector = selector => ({
    '[data-statement-category="0"]': category, '[data-statement-congregation="0"]': congregation,
    '[data-statement-congregation-section="0"]': section, '[data-statement-congregation-info="0"]': info,
    '[data-statement-description="0"]': description
  })[selector];
  const change = (target, kind) => list.listeners.change({ target:{ closest: selector => selector === kind ? target : null } });
  change(category, '[data-statement-category]');
  assert.equal(section.hidden, false);
  assert.equal(description.value, 'Taxa de Manutenção (123)');
  await ui.submit('#statement-review-form');
  assert.equal(saved, undefined);
  assert.match(ui.errors.at(-1), /Selecione uma congregação/);
  congregation.value = 'g';
  change(congregation, '[data-statement-congregation]');
  assert.equal(description.value, 'Taxa de Manutenção - Garibaldi (123)');
  assert.match(info.textContent, /Maria.*50,00.*40,00/);
  description.value = 'Histórico personalizado';
  await ui.submit('#statement-review-form');
  assert.equal(saved.entries[0].congregationId, 'g');
  assert.equal(saved.entries[0].congregationName, 'Garibaldi');
  assert.equal(saved.entries[0].description, 'Histórico personalizado');
});

test('classificação de despesa fixa é salva e reaberta', async () => {
  let saved;
  const ui = await renderer({ saveParameters: async next => { saved = structuredClone(next); } });
  ui.evaluate("openCategory('expense')");
  const f = ui.get('#category-form').elements;
  assert.equal(ui.get('#category-fixed-label').hidden, false);
  f.description.value = 'Energia'; f.letter.value = 'E'; f.fixedExpense.checked = true;
  await ui.submit('#category-form');
  assert.equal(saved.categories.expense[0].fixedExpense, true);
  assert.match(ui.get('#expense-categories').innerHTML, /Despesa fixa/);
  ui.context.catId = saved.categories.expense[0].id;
  ui.evaluate("openCategory('expense', catId)");
  assert.equal(f.fixedExpense.checked, true);
  f.fixedExpense.checked = false;
  await ui.submit('#category-form');
  assert.equal(saved.categories.expense[0].fixedExpense, false);
  ui.evaluate("openCategory('income')");
  assert.equal(ui.get('#category-fixed-label').hidden, true);
});

test('seleção em massa acompanha mudanças individuais e confirma salvar apenas extrato', async () => {
  let saved, confirmations = 0, allow = false;
  const ui = await renderer({ save: async (_month, next) => { saved = structuredClone(next); } });
  ui.context.testData = blank();
  ui.context.confirmSave = () => { confirmations++; return allow; };
  ui.evaluate(`data = testData; month = '2026-12'; statementDraft = {
    month, account:'bank', bank:'next', category:{id:'c',description:'Extratos',priority:1},
    description:'Extrato', attachment:{name:'a.pdf',data:'YQ=='},
    entries:[{date:'2026-12-01',type:'income',amount:100,document:'1',description:'Original'},
      {date:'2026-12-02',type:'expense',amount:200,document:'2',description:'Outra'}] };
    data.entries.push({id:'anterior',description:'Manual'});
    message = async (_title, _text, confirm) => confirm ? confirmSave() : true;`);
  ui.get('#statement-review-dialog').showModal();
  const inputs = [{ checked:true, dataset:{ statementIndex:'0' } }, { checked:true, dataset:{ statementIndex:'1' } }];
  ui.get('#statement-review-list').querySelectorAll = () => inputs;
  ui.evaluate('updateStatementSelectionButtons()');
  assert.equal(ui.get('#statement-select-all').disabled, true);
  assert.equal(ui.get('#statement-deselect-all').disabled, false);
  inputs[0].checked = false;
  ui.get('#statement-review-list').listeners.change({ target: { closest: selector => selector === '[data-statement-index]' ? inputs[0] : null } });
  assert.equal(ui.get('#statement-select-all').disabled, false);
  assert.equal(ui.get('#statement-deselect-all').disabled, false);
  ui.get('#statement-deselect-all').onclick();
  assert.ok(inputs.every(input => !input.checked));
  assert.equal(ui.get('#statement-deselect-all').disabled, true);
  await ui.submit('#statement-review-form');
  assert.equal(confirmations, 1);
  assert.equal(saved, undefined);
  assert.equal(ui.get('#statement-review-dialog').open, true);
  ui.get('#statement-select-all').onclick();
  assert.ok(inputs.every(input => input.checked));
  assert.equal(ui.get('#statement-select-all').disabled, true);
  ui.get('#statement-deselect-all').onclick();
  allow = true;
  await ui.submit('#statement-review-form');
  assert.equal(confirmations, 2);
  assert.equal(saved.entries.length, 1);
  assert.equal(saved.entries[0].description, 'Manual');
  assert.equal(saved.documents[0].attachment.name, 'a.pdf');
  assert.equal(ui.get('#statement-review-dialog').open, false);
});

test('documento protegido exige PDF e senha, trata erro e salva somente arquivo desbloqueado', async () => {
  let saved, picked = { name:'extrato.pdf', data:'cHJvdGVnaWRv' }, calls = 0;
  const ui = await renderer({
    pickAttachment: async () => picked,
    unlockPdf: async (attachment, password) => {
      calls++;
      assert.equal(attachment.name, 'extrato.pdf');
      if (password !== 'correta') throw new Error("Error invoking remote method 'attachment:unlock-pdf': Error: Informe a senha correta do PDF.");
      return { name:attachment.name, data:'bGl2cmU=' };
    },
    save: async (_month, next) => { saved = structuredClone(next); }
  });
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; parameters.documentCategories = [{id:'d',description:'Extratos',priority:3}]");
  ui.get('#add-month-document').onclick();
  await ui.get('#month-document-pick').onclick();
  const f = ui.get('#month-document-form').elements;
  f.category.value = 'd'; f.description.value = 'Banco'; f.hasPassword.checked = true;
  f.hasPassword.listeners.change({ currentTarget:f.hasPassword });
  assert.equal(ui.get('#month-document-password-label').hidden, false);
  await ui.submit('#month-document-form');
  assert.match(ui.errors.at(-1), /Informe a senha/);
  f.password.value = 'errada';
  await ui.submit('#month-document-form');
  assert.equal(f.password.value, '');
  assert.match(ui.errors.at(-1), /^Informe a senha correta/);
  assert.equal(saved, undefined);
  assert.equal(ui.get('#month-document-dialog').open, true);
  f.password.value = 'correta';
  await ui.submit('#month-document-form');
  assert.equal(calls, 2);
  assert.equal(saved.documents[0].attachment.data, 'bGl2cmU=');
  assert.equal(JSON.stringify(saved).includes('correta'), false);
  ui.get('#add-month-document').onclick();
  picked = { name:'imagem.png', data:'YQ==' };
  await ui.get('#month-document-pick').onclick();
  f.category.value = 'd'; f.description.value = 'Imagem'; f.hasPassword.checked = true; f.password.value = 'senha';
  await ui.submit('#month-document-form');
  assert.match(ui.errors.at(-1), /apenas para arquivos PDF/);
  ui.get('#month-document-dialog').close();
  assert.equal(f.password.value, '');
});

test('cancelar documento durante desbloqueio não salva nem apaga senha de novo formulário', async () => {
  let finish, saved = false;
  const ui = await renderer({
    pickAttachment: async () => ({ name:'a.pdf', data:'YQ==' }),
    unlockPdf: () => new Promise(resolve => { finish = resolve; }),
    save: async () => { saved = true; }
  });
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; parameters.documentCategories = [{id:'d',description:'Extratos',priority:3}]");
  ui.get('#add-month-document').onclick();
  await ui.get('#month-document-pick').onclick();
  const f = ui.get('#month-document-form').elements;
  f.category.value = 'd'; f.description.value = 'Extrato'; f.hasPassword.checked = true; f.password.value = 'senha antiga';
  const pending = ui.submit('#month-document-form');
  ui.get('#month-document-dialog').close();
  ui.get('#add-month-document').onclick();
  f.password.value = 'senha nova';
  finish({ name:'a.pdf', data:'Yg==' });
  await pending;
  assert.equal(saved, false);
  assert.equal(f.password.value, 'senha nova');
});

test('documentos mensais podem ser incluídos, editados, visualizados e excluídos', async () => {
  let saved;
  const { validateMonth } = require('../lib/accounting');
  const ui = await renderer({
    pickAttachment: async () => ({ name: 'extrato.pdf', data: 'YWJj' }),
    save: async (month, next) => { validateMonth(month, next); saved = structuredClone(next); }
  });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12'; parameters.documentCategories = [{id:'d',description:'Extratos',priority:3}]`);
  ui.get('#add-month-document').onclick();
  await ui.get('#month-document-pick').onclick();
  const fields = ui.get('#month-document-form').elements;
  fields.category.value = 'd'; fields.description.value = 'Banco';
  await ui.submit('#month-document-form');
  assert.equal(saved.documents[0].description, 'Banco');
  const docId = saved.documents[0].id;
  ui.evaluate("data.documents[0].bank = 'next'");
  let button = { dataset: { documentAction: 'preview', id: docId } };
  await ui.get('#month-documents').listeners.click({ target: { closest: () => button } });
  assert.equal(ui.get('#attachment-preview-dialog').open, true);
  button = { dataset: { documentAction: 'edit', id: docId } };
  await ui.get('#month-documents').listeners.click({ target: { closest: () => button } });
  fields.description.value = 'Conta corrente';
  await ui.submit('#month-document-form');
  assert.equal(saved.documents[0].description, 'Conta corrente');
  assert.equal(saved.documents[0].bank, 'next');
  button = { dataset: { documentAction: 'delete', id: docId } };
  await ui.get('#month-documents').listeners.click({ target: { closest: () => button } });
  assert.equal(saved.documents.length, 0);
});

test('senha configurada é mascarada no formulário, carregada no extrato e removida ao fechar', async () => {
  let saved;
  const encrypted = { mode:'local', encrypted:'valor' };
  const ui = await renderer({
    decryptPassword: async value => { assert.equal(value.mode, 'local'); return 'senha-teste'; },
    encryptPassword: async value => { assert.equal(value, 'nova-senha'); return encrypted; },
    saveParameters: async value => { saved = structuredClone(value); }
  });
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; parameters.statementPassword = {mode:'local'}");
  await ui.evaluate('openParameters()');
  const f = ui.get('#parameters-form').elements;
  assert.equal(f.statementPassword.value, 'senha-teste');
  f.statementPassword.value = 'nova-senha';
  await ui.submit('#parameters-form');
  assert.equal(saved.statementPassword.encrypted, 'valor');
  assert.equal(f.statementPassword.value, '');
  await ui.get('#read-statement').onclick();
  assert.equal(ui.get('#statement-form').elements.password.value, 'senha-teste');
  ui.get('#statement-dialog').close();
  assert.equal(ui.get('#statement-form').elements.password.value, '');
});

test('anexo protegido solicita senha, permite tentar novamente e nunca anexa arquivo protegido ao cancelar', async () => {
  let calls = 0;
  const original = { name:'conta.pdf', data:'cHJvdGVnaWRv' };
  const ui = await renderer({
    pickAttachment: async () => original,
    inspectPdf: async () => ({ needsPassword:true }),
    unlockPdf: async (_attachment, password) => {
      calls++;
      if (password !== 'correta') throw new Error('Informe a senha correta do PDF.');
      return { name:'conta.pdf', data:'bGl2cmU=' };
    }
  });
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; openEntry(); answers = ['errada', 'correta']; passwordPrompt = async () => answers.shift()");
  await ui.get('#entry-attach').onclick();
  assert.equal(calls, 2);
  assert.equal(ui.evaluate('draft.attachment.data'), 'bGl2cmU=');
  ui.evaluate("answers = [null]");
  await ui.get('#entry-attach').onclick();
  assert.equal(ui.evaluate('draft.attachment.data'), 'bGl2cmU=');
});

test('desbloqueia anexos protegidos da nota e da diferença antes de associá-los', async () => {
  const ui = await renderer({
    pickAttachment: async () => ({ name:'nota.pdf', data:'cHJvdGVnaWRv' }),
    inspectPdf: async () => ({ needsPassword:true }),
    unlockPdf: async (_file, password) => {
      assert.equal(password, 'senha');
      return { name:'nota.pdf', data:'bGl2cmU=' };
    }
  });
  ui.context.testData = blank();
  ui.evaluate("data = testData; month = '2026-12'; openEntry(); draft.receipts.push({id:'r', amountText:'1,00', hasDifference:true, difference:{description:'Taxa',amount:100}}); passwordPrompt = async () => 'senha'");
  const click = async action => {
    const button = { dataset:{ receiptAction:action }, closest:() => ({ dataset:{ receipt:'0' } }) };
    await ui.get('#receipts').listeners.click({ target:{ closest:() => button } });
  };
  await click('attach');
  await click('attach-difference');
  assert.equal(ui.evaluate('draft.receipts[0].attachment.data'), 'bGl2cmU=');
  assert.equal(ui.evaluate('draft.receipts[0].difference.attachment.data'), 'bGl2cmU=');
});

test('resposta tardia da leitura cancelada não abre revisão', async () => {
  let finish;
  const ui = await renderer({
    pickAttachment: async () => ({ name:'extrato.pdf', data:'YWJj' }),
    readStatement: () => new Promise(resolve => { finish = resolve; })
  });
  ui.context.testData = blank();
  ui.evaluate(`data = testData; month = '2026-12';
    parameters.categories.income = [{id:'i',description:'Receita',letter:'R'}];
    parameters.categories.expense = [{id:'e',description:'Despesa',letter:'D'}];
    parameters.documentCategories = [{id:'c',description:'Extratos',priority:1}]`);
  await ui.get('#read-statement').onclick(); await ui.get('#statement-pick').onclick();
  const f = ui.get('#statement-form').elements;
  f.income.value = 'i'; f.expense.value = 'e'; f.documentCategory.value = 'c'; f.account.value = 'bank'; f.description.value = 'Extrato';
  const pending = ui.submit('#statement-form');
  ui.get('#statement-dialog').close();
  await ui.get('#read-statement').onclick();
  finish({ entries: [], attachment: { name:'extrato.pdf', data:'YWJj' } });
  await pending;
  assert.equal(ui.get('#statement-review-dialog').open, false);
  assert.equal(ui.evaluate('statementDraft'), null);
});

test('classificação de documento mantém prioridade inteira e é gravada nos parâmetros', async () => {
  let saved;
  const { validateParameters } = require('../lib/storage');
  const ui = await renderer({ saveParameters: async next => { validateParameters(next); saved = structuredClone(next); } });
  ui.get('#add-document-category').onclick();
  const fields = ui.get('#document-category-form').elements;
  fields.description.value = 'Extratos'; fields.priority.value = '1.5';
  await ui.submit('#document-category-form');
  assert.match(ui.errors.at(-1), /prioridade inteira/);
  fields.priority.value = '2';
  await ui.submit('#document-category-form');
  assert.equal(ui.evaluate('parameterDraft.documentCategories[0].priority'), 2);
  assert.equal(saved, undefined);
  await ui.submit('#parameters-form');
  assert.equal(saved.documentCategories[0].description, 'Extratos');
  assert.equal(saved.documentCategories[0].priority, 2);
});
