const ids=['name','weight','filament','days','hours','minutes','labor','failure','fees','fixedFee','margin','quantity'];
const el=id=>document.getElementById(id), money=n=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}), num=id=>Number(el(id).value)||0, storage='kroma-calculos-v1';
let result=null, market="Venda direta", editingId=null;
function selectMarket(value,loadRates=false){market=value;const badge=el('r-market');badge.textContent=value;badge.className='market-badge '+(value==='Shopee'?'shopee':value==='Mercado Livre'?'ml':'direct');document.querySelectorAll('[data-market]').forEach(b=>{const active=b.dataset.market===value;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active))});if(loadRates){let rates={};try{rates=JSON.parse(localStorage.getItem(ratesKey())||'{}')}catch{}el('fees').value=rates[value]?.fees??0;el('fixedFee').value=rates[value]?.fixedFee??0;calculate()}}
function saveRates(){try{const rates=JSON.parse(localStorage.getItem(ratesKey())||'{}');rates[market]={fees:el('fees').value,fixedFee:el('fixedFee').value};localStorage.setItem(ratesKey(),JSON.stringify(rates))}catch{el('error').textContent='Não foi possível guardar as taxas neste navegador.'}}
function setCostScope(select, scope) {
  select.value = scope === 'order' ? 'order' : 'unit';
}

function extras() {
  return [...el('extra-items').querySelectorAll('.extra-row')].map(row => ({
    name: row.querySelector('.extra-name').value,
    amount: row.querySelector('.extra-amount').value,
    scope: row.querySelector('.cost-scope').value
  }));
}

function addExtra(item = {}) {
  const row = document.createElement('div');
  row.className = 'extra-row';
  row.innerHTML = `
    <label class="extra-description">Descrição
      <input class="extra-name" type="text" placeholder="Ex.: Embalagem">
    </label>
    <label class="extra-value">Valor
      <div class="input-wrap"><span>R$</span><input class="extra-amount" type="number" min="0" step="any" placeholder="0,00"></div>
    </label>
    <label class="extra-charge">Cobrança
      <span class="cost-select">
        <select class="cost-scope"><option value="unit">Por peça</option><option value="order">Por pedido</option></select>
        <i class="fi fi-rr-angle-small-right" aria-hidden="true"></i>
      </span>
    </label>
    <button type="button" class="remove-extra" aria-label="Remover custo adicional" title="Remover custo adicional">
      <i class="fi fi-rr-cross-small" aria-hidden="true"></i>
    </button>
  `;
  const name = row.querySelector('.extra-name');
  const amount = row.querySelector('.extra-amount');
  const scope = row.querySelector('.cost-scope');
  name.value = item.name ?? '';
  amount.value = item.amount ?? '';
  setCostScope(scope, item.scope);
  name.addEventListener('input', calculate);
  amount.addEventListener('input', calculate);
  scope.addEventListener('change', calculate);
  row.querySelector('.remove-extra').onclick = () => {
    row.remove();
    calculate();
  };
  el('extra-items').append(row);
}

function setExtras(items) {
  el('extra-items').replaceChildren();
  items.forEach(addExtra);
}

function renderExtraBreakdown(items) {
  const list = el('extra-breakdown');
  list.replaceChildren();
  for (const item of items) {
    const row = document.createElement('div');
    const name = document.createElement('span');
    const value = document.createElement('span');
    name.textContent = item.name + (item.scope === 'order' ? ' · Por pedido' : ' · Por peça');
    value.textContent = money(item.total);
    row.append(name, value);
    list.append(row);
  }
  list.hidden = !items.length;
}
function priceText() {
  const current = priceEditor.value.trim();
  return editingPrice && current === initialPriceText ? previousPrice.trim() : current;
}

function manualPrice() {
  const value = priceText();
  if (!value) return null;
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value)) return NaN;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0.01 ? parsed : NaN;
}

function calculate() {
  const items = extras();
  const override = manualPrice();
  const manual = override !== null;
  const inputs = ids.slice(1).filter(id => id !== 'quantity').map(num);
  const quantity = num('quantity');
  const validQuantity = Number.isInteger(quantity) && quantity >= 1 && quantity <= 1_000_000;
  const count = validQuantity ? quantity : 1;
  const feeRate = num('fees') / 100;
  const margin = num('margin') / 100;
  const fixedFee = num('fixedFee');
  const invalid = inputs.some(value => !Number.isFinite(value) || value < 0) ||
    ['days', 'hours', 'minutes'].some(id => !Number.isInteger(num(id))) ||
    items.some(item => !Number.isFinite(Number(item.amount)) || Number(item.amount) < 0) ||
    num('fees') + num('margin') >= 100;
  const invalidPrice = Number.isNaN(override);

  const filament = num('weight') * num('filament') / 1000 * count;
  const minutesPerPiece = num('days') * 1440 + num('hours') * 60 + num('minutes');
  const totalMinutes = minutesPerPiece * count;
  const costs = costProfile.snapshot();
  const machine = totalMinutes / 60 * Number(costs.machine);
  const energy = totalMinutes / 60 * Number(costs['printer-watts']) / 1000 * Number(costs['energy-rate']);
  const additionalItems = items.filter(item => item.name.trim() || item.amount !== '');
  if (num('labor')) {
    additionalItems.unshift({ name: 'Mão de obra', amount: num('labor'), scope: el('labor-scope').value });
  }
  const breakdown = additionalItems.map(item => ({
    name: item.name.trim() || 'Custo sem descrição',
    scope: item.scope,
    total: (Number(item.amount) || 0) * (item.scope === 'order' ? 1 : count)
  }));
  const extra = breakdown.reduce((sum, item) => sum + item.total, 0);
  const productionCost = filament + machine + energy + extra;
  const failureRate = num('failure') / 100;
  const failure = productionCost * failureRate;
  const cost = productionCost + failure;
  const unitCost = cost / count;
  const suggested = invalid ? 0 : Math.round((unitCost + fixedFee) / (1 - feeRate - margin) * 100) / 100;
  const ready = !invalid && Number.isFinite(suggested) && num('weight') > 0 && num('filament') > 0;
  const price = manual ? (invalidPrice ? 0 : override) : suggested;
  const total = orderTotal(price, count);
  const fees = total * feeRate + fixedFee * count;
  const profit = total - cost - fees;
  result = { price, cost: unitCost, valid: ready && !invalidPrice && validQuantity && Number.isFinite(total) && Number.isFinite(fees) };
  el('piece-total-label').textContent = validQuantity ? 'Total · ' + quantityLabel(quantity) : 'Total';
  el('piece-total-value').textContent = result.valid ? money(total) : '–';

  priceEditor.placeholder = (ready ? suggested : 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false
  });
  el('sale-price-value').textContent = money(manual && !invalidPrice ? price : ready ? suggested : 0);
  priceEditor.setAttribute('aria-invalid', String(invalidPrice));
  el('reset-price').hidden = !manual;
  el('price-note').textContent = !ready ? 'Informe o peso e o preço do filamento para ver a sugestão.' :
    manual ? 'Sugestão automática: ' + money(suggested) + ' por unidade.' :
    'Sugestão automática por unidade.';
  el('r-time').textContent = Math.floor(totalMinutes / 60) + ' h ' + String(totalMinutes % 60).padStart(2, '0') + ' min';
  renderExtraBreakdown(breakdown);
  for (const [id, value] of Object.entries({ filament, machine, energy, extra, failure, cost, fees, profit })) {
    el('r-' + id).textContent = money(value);
  }
  el('r-profit').classList.toggle('negative-profit', profit < 0);
  el('error').textContent = invalid ? 'Use valores positivos, tempo em números inteiros e taxas + margem abaixo de 100%.' :
    invalidPrice ? 'Informe um preço a partir de R$ 0,01, com até duas casas decimais.' :
    !validQuantity ? 'Informe uma quantidade inteira entre 1 e 1.000.000.' : '';
}
let user = null;
let accountRecords = [];
let historyRequest = 0;
let cloudRequest = null;
let accountStartupError = '';
const serverAvailable = window.location.protocol !== 'file:';
const openServerMessage = 'O login precisa do servidor Kroma. Abra http://127.0.0.1:3000/#entrar.';

function localRecords() {
  try {
    const data = JSON.parse(localStorage.getItem(storage) || '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function records() {
  return user ? accountRecords : localRecords();
}

function ratesKey() {
  return user ? 'kroma-taxas-v1:' + user.email : 'kroma-taxas-v1';
}

async function api(path, method = 'GET', body) {
  if (accountStartupError) throw new Error(accountStartupError);
  if (cloudRequest) return cloudRequest(path, method, body, user);
  if (!serverAvailable) throw new Error(openServerMessage);
  let response;
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (user) headers['X-Kroma-Account'] = encodeURIComponent(user.email);
  try {
    response = await fetch('/api/' + path, { method, headers, body: JSON.stringify(body) });
  } catch {
    throw new Error('Não foi possível conectar ao servidor. Tente novamente.');
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error(openServerMessage);
  }
  const data = await response.json().catch(() => null);
  if (path === 'config' && (!response.ok || !data || !Object.hasOwn(data, 'supabase'))) {
    throw new Error(data?.error || 'Esta página não encontrou a configuração do Kroma.');
  }
  if (response.status === 401 && /^(calculations|filaments|admin|cost-catalog|orders|products|inventory|cost-profile|quote-folders)(\/|$)/.test(path) && user) {
    setUser(null);
    page('entrar');
    el('login-error').textContent = 'A sessão terminou. Entre novamente.';
  }
  if (!response.ok || !data) {
    throw new Error(data?.error || 'O servidor do Kroma retornou uma resposta inesperada.');
  }
  return data;
}

function setUser(nextUser) {
  const previousUser = user;
  user = nextUser;
  if (previousUser?.email !== user?.email) {
    accountRecords = [];
    historyRequest++;
    quotes.reset();
    el('history-list').replaceChildren();
    costProfile.load();
    resetCalculation();
    el('history-search').value = '';
    el('history-market').value = '';
    el('import-file').value = '';
    el('history-status').textContent = '';
    filamentLoad++;
    filamentEditDialog.close();
    deleteDialog.close();
    el('filament-in-use-list').replaceChildren();
    el('filament-stored-list').replaceChildren();
    el('filament-search').value = '';
    el('filament-filter').value = '';
    updateFilamentCounts();
    el('filament-form').reset();
    el('filament-form-error').textContent = '';
    el('filament-status').textContent = '';
    resetCostCatalog();
    administration?.reset();
    orders.reset();
    products.reset();
    inventory.reset();
  }
  el('login-link').hidden = Boolean(user);
  el('account-link').hidden = !user;
  const words = user?.name?.trim().normalize().split(/\s+/).filter(Boolean) || [];
  const initials = words.slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase('pt-BR') || 'K';
  el('account-link-avatar').textContent = initials;
  el('profile-avatar').textContent = initials;
  el('account-name').textContent = user?.name || '';
  el('account-email').textContent = user?.email || '';
  el('save-note').textContent = user ? 'Seu histórico é salvo na sua conta.' :
    'Os cálculos salvos sem entrar ficam neste navegador.';
  updateHistoryControls();
}

function updateHistoryControls() {
  const hasLocal = localRecords().length > 0;
  el('export-local').hidden = !hasLocal;
  el('export-account').hidden = !user;
  el('import-local').hidden = !user || !hasLocal;
  el('import-file-label').hidden = !user;
  el('history-description').textContent = user ? 'Consulte as precificações salvas na sua conta.' :
    'Consulte os cálculos locais ou entre para acessar o histórico da sua conta.';
}

async function refreshHistory({ showLoading = true } = {}) {
  const request = ++historyRequest;
  const status = el(el('orcamentos').hidden ? 'history-status' : 'quote-status');
  if (showLoading) status.textContent = 'Carregando registros…';
  try {
    const data = await api('calculations');
    if (request !== historyRequest) return;
    accountRecords = data.records;
    render();
    if (showLoading) status.textContent = '';
  } catch (error) {
    if (request === historyRequest) status.textContent = error.message;
  }
}

function configureAuth(formId, errorId, endpoint) {
  const form = el(formId);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('button');
    el(errorId).textContent = '';
    el('register-status').textContent = '';
    submit.disabled = true;
    try {
      const data = await api(endpoint, 'POST', Object.fromEntries(new FormData(form)));
      form.reset();
      if (data.confirmationRequired) {
        el('register-status').textContent = 'O cadastro imediato depende de desativar “Confirm Email” nas configurações do Supabase.';
        return;
      }
      setUser(data.user);
      page('history');
    } catch (error) {
      el(errorId).textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}

function removeCalculation(item) {
  const name = item.values.name?.trim() || 'Produto sem nome';
  const gallery = !el('orcamentos').hidden;
  openDeleteDialog({
    screen: gallery ? 'orcamentos' : 'history',
    label: gallery ? 'Excluir orçamento' : 'Excluir cálculo',
    description: 'Remover “' + name + '” do Histórico e de Meus orçamentos? As duas abas usam o mesmo registro.',
    async remove() {
      if (user) await api('calculations/' + item.id, 'DELETE');
      else localStorage.setItem(storage, JSON.stringify(localRecords().filter(record => record.id !== item.id)));
    },
    onDeleted() {
      historyRequest++;
      accountRecords = accountRecords.filter(record => record.id !== item.id);
      updateHistoryControls();
      render();
      el(gallery ? 'quote-status' : 'history-status').textContent = gallery ? 'Orçamento excluído.' : 'Cálculo excluído.';
    }
  });
}

async function importHistory(readRecords) {
  el('import-local').disabled = true;
  el('import-file').disabled = true;
  el('history-status').textContent = 'Importando histórico…';
  try {
    const { count } = await api('calculations/import', 'POST', { records: await readRecords() });
    el('history-status').textContent = count === 1 ? '1 cálculo importado.' : count + ' cálculos importados.';
    await refreshHistory({ showLoading: false });
  } catch (error) {
    el('history-status').textContent = error.message;
  } finally {
    el('import-local').disabled = false;
    el('import-file').disabled = false;
    el('import-file').value = '';
  }
}
const screens = new Map(
  [...document.querySelectorAll('[data-page-title]')].map(screen => [screen.id, screen])
);
const mainNav = el('main-nav');
const navToggle = el('nav-toggle');
const navLinks = mainNav.querySelectorAll('.nav');
const sidebarToggle = el('sidebar-toggle');
for (const link of navLinks) {
  const label = document.createElement('span');
  label.className = 'nav-text';
  label.textContent = link.lastChild.textContent;
  link.lastChild.replaceWith(label);
  link.title = label.textContent;
}
const sidebar = document.querySelector('.site-header');
let sidebarPinned = false;
let sidebarHovered = false;
try { sidebarPinned = localStorage.getItem('kroma-sidebar') === 'pinned'; } catch {}
function updateSidebar() {
  const expanded = sidebarPinned || sidebarHovered || !!sidebar.querySelector(':focus-visible');
  document.body.classList.toggle('pinned-sidebar', sidebarPinned);
  sidebar.classList.toggle('is-expanded', expanded);
  sidebarToggle.setAttribute('aria-expanded', String(expanded));
  sidebarToggle.setAttribute('aria-pressed', String(sidebarPinned));
  sidebarToggle.title = sidebarPinned ? 'Voltar à expansão automática' : 'Fixar menu aberto';
  sidebarToggle.setAttribute('aria-label', sidebarToggle.title);
}
sidebar.addEventListener('pointerenter', event => {
  if (event.pointerType === 'touch') return;
  sidebarHovered = true;
  updateSidebar();
});
sidebar.addEventListener('pointerleave', () => {
  sidebarHovered = false;
  updateSidebar();
});
sidebar.addEventListener('focusin', updateSidebar);
sidebar.addEventListener('focusout', () => queueMicrotask(updateSidebar));
updateSidebar();
sidebarToggle.onclick = () => {
  sidebarPinned = !sidebarPinned;
  updateSidebar();
  try { localStorage.setItem('kroma-sidebar', sidebarPinned ? 'pinned' : 'auto'); } catch {}
};

function setMenuOpen(open) {
  navToggle.setAttribute('aria-expanded', String(open));
}

navToggle.addEventListener('click', () => setMenuOpen(navToggle.getAttribute('aria-expanded') !== 'true'));
mainNav.addEventListener('click', event => {
  if (event.target.closest('.nav')) {
    if (navToggle.getAttribute('aria-expanded') === 'true') navToggle.focus();
    setMenuOpen(false);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && navToggle.getAttribute('aria-expanded') === 'true') {
    setMenuOpen(false);
    navToggle.focus();
  }
});
document.addEventListener('click', event => {
  if (!mainNav.contains(event.target) && !navToggle.contains(event.target)) setMenuOpen(false);
});

function showPage() {
  setMenuOpen(false);
  let screen = screens.get(window.location.hash.slice(1)) || screens.get('inicio');
  if (screen.id === 'conta' && !user) screen = screens.get('entrar');
  if (user && (screen.id === 'entrar' || screen.id === 'cadastro')) screen = screens.get('conta');

  screens.forEach(item => { item.hidden = item !== screen; });
  if (screen.id === 'conta') el('account-link').setAttribute('aria-current', 'page');
  else el('account-link').removeAttribute('aria-current');
  navLinks.forEach(link => {
    const active = link.hash === '#' + screen.id;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  const title = screen.dataset.pageTitle;
  document.title = 'Kroma | ' + title;
  if (screen.id !== 'calc') el('quote-dialog').close();
  if (screen.id !== 'calc' && screen.id !== 'orcamentos') el('folder-dialog').close();
  if (screen.id === 'calc' || screen.id === 'orcamentos') {
    el('quote-status').textContent = '';
    quotes.loadFolders();
    render();
    if (user) refreshHistory();
    else el('quote-count').textContent = localRecords().length;
  }
  if (screen.id === 'history') {
    updateHistoryControls();
    render();
    if (user) refreshHistory();
  }
  if (screen.id === 'filamentos') refreshFilaments();
  else filamentEditDialog.close();
  if (screen.id === 'custos' || screen.id === 'calc') refreshCostCatalog();
  if (screen.id === 'pedidos') orders.refresh();
  if (screen.id === 'catalogo') products.refresh();
  if (screen.id === 'estoque') inventory.refresh();
  if (screen.id === 'administracao') {
    if (administration) administration.refresh();
    else el('admin-status').textContent = 'Reinicie o servidor Kroma para carregar a Administração.';
  } else administration?.close();
  if (deleteDialog.open && pendingDelete?.screen !== screen.id) deleteDialog.close();
  window.scrollTo(0, 0);
}

function page(name) {
  const hash = '#' + name;
  if (window.location.hash !== hash) window.location.hash = hash;
  else showPage();
}
function calculationValues() {
  const values = Object.fromEntries(ids.map(id => [id, el(id).value]));
  Object.assign(values, costProfile.snapshot());
  values.laborScope = el('labor-scope').value;
  return values;
}

function loadCalculation(item) {
  quotes.start(item.values);
  const defaults = { name: '', days: '', hours: '', minutes: '' };
  for (const id of ids) el(id).value = item.values[id] ?? defaults[id] ?? 0;
  costProfile.restore(item.values);
  el('quantity').value = String(savedQuantity(item));
  setCostScope(el('labor-scope'), item.values.laborScope);
  const savedUnitPrice = isLegacyBatch(item) && Number.isFinite(item.price) && item.price > 0 ? item.price.toFixed(2) : '';
  el('priceOverride').value = item.values.priceOverride ?? savedUnitPrice;
  closePriceEditor();
  if (item.values.days === undefined && item.values.minutes === undefined) {
    const minutes = Math.round((Number(item.values.hours) || 0) * 60);
    el('days').value = Math.floor(minutes / 1440);
    el('hours').value = Math.floor(minutes / 60) % 24;
    el('minutes').value = minutes % 60;
  }
  selectMarket(item.market || 'Venda direta');
  setExtras(item.extras ?? (Number(item.values.other) ? [{ name: 'Embalagem e outros', amount: item.values.other }] : []));
}

function render() {
  const all = records();
  el('quote-count').textContent = all.length;
  const gallery = !el('orcamentos').hidden;
  if (!gallery && el('history').hidden) return;
  const list = el(gallery ? 'quote-list' : 'history-list');
  const query = normalizeFilamentName(el('history-search').value.trim());
  const channel = el('history-market').value;
  const data = gallery ? quotes.filter(all) : all.filter(item =>
    normalizeFilamentName(item.values.name || '').includes(query) &&
    (!channel || (item.market || 'Venda direta') === channel));
  list.replaceChildren();
  el(gallery ? 'quote-results' : 'count').textContent = data.length + (gallery ? ' orçamento' : ' cálculo') + (data.length === 1 ? '' : 's');
  if (!data.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = all.length ? 'Nenhum orçamento encontrado nesta seleção.' : 'Crie seu primeiro orçamento na calculadora.';
    if (!gallery) empty.textContent = all.length ? 'Nenhum cálculo encontrado.' : 'Nenhum cálculo salvo ainda.';
    list.append(empty);
    return;
  }
  for (const item of data) {
    const row = document.createElement('article');
    row.className = 'history-row';
    const info = document.createElement('div');
    info.className = 'history-item-info';
    const title = document.createElement('h3');
    const channelBadge = document.createElement('span');
    channelBadge.className = 'history-item-channel';
    channelBadge.textContent = item.market || 'Venda direta';
    const date = document.createElement('p');
    date.textContent = new Date(item.date).toLocaleString('pt-BR');
    const details = document.createElement('p');
    const quantity = savedQuantity(item);
    title.textContent = item.values.name || 'Produto sem nome';
    details.textContent = [
      quantity > 1 ? quantityLabel(quantity) : '', (item.values.weight || 0) + ' g', 'Custo un. ' + money(item.cost)
    ].filter(Boolean).join(' · ');
    const customer = document.createElement('p');
    customer.className = 'quote-customer';
    customer.textContent = item.values.customer || 'Cliente não informado';
    const folder = document.createElement('p');
    folder.textContent = [item.values.folder || 'Sem pasta',item.values.material].filter(Boolean).join(' · ');
    if (gallery) info.append(title, customer, channelBadge, date, details, folder);
    else info.append(title, channelBadge, date, details);
    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const total = document.createElement('div');
    total.className = 'history-item-total';
    const totalLabel = document.createElement('span');
    totalLabel.textContent = 'Total de venda';
    const amount = document.createElement('strong');
    amount.textContent = money(orderTotal(item.price, quantity));
    total.append(totalLabel, amount);
    const change = (id, label) => {
      editingId = id;
      loadCalculation(item);
      el('save').textContent = label;
      calculate();
      page('calc');
    };
    const open = document.createElement('button');
    open.textContent = 'Abrir';
    open.onclick = () => {
      if (isLegacyBatch(item)) change(null, 'Salvar como novo orçamento');
      else change(item.id, 'Atualizar orçamento');
    };
    const duplicate = document.createElement('button');
    duplicate.textContent = 'Duplicar';
    duplicate.onclick = () => change(null, 'Salvar como novo orçamento');
    const del = document.createElement('button');
    del.className = 'history-delete';
    del.textContent = 'Excluir';
    del.onclick = () => removeCalculation(item);
    const pdf = document.createElement('button');
    pdf.textContent = 'PDF';
    pdf.title = 'Imprimir ou salvar em PDF';
    pdf.onclick = () => quotes.printQuote(item);
    actions.append(open, duplicate);
    if (gallery) {
      actions.append(pdf);
      row.append(quotes.cover(item));
    }
    actions.append(del);
    row.append(info, total, actions);
    list.append(row);
  }
}
ids.forEach(id => el(id).addEventListener('input', calculate));
const priceEditor = el('priceOverride');
let previousPrice = '';
let initialPriceText = '';
let editingPrice = false;

function closePriceEditor({ focusButton = false } = {}) {
  editingPrice = false;
  el('sale-price-editor').hidden = true;
  el('sale-price-display').hidden = false;
  if (focusButton) el('edit-price').focus();
}

function commitPriceEditor({ focusButton = false } = {}) {
  if (!editingPrice) return;
  const value = manualPrice();
  if (Number.isNaN(value)) return;
  priceEditor.value = value === null ? '' : String(value);
  closePriceEditor({ focusButton });
  calculate();
}

el('edit-price').onclick = () => {
  previousPrice = priceEditor.value;
  initialPriceText = previousPrice ? previousPrice.replace('.', ',') :
    priceEditor.placeholder === '0,00' ? '' : priceEditor.placeholder;
  priceEditor.value = initialPriceText;
  editingPrice = true;
  el('sale-price-editor').hidden = false;
  priceEditor.focus();
  priceEditor.select();
  el('sale-price-display').hidden = true;
};
priceEditor.addEventListener('input', calculate);
priceEditor.addEventListener('blur', () => commitPriceEditor());
priceEditor.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    priceEditor.value = previousPrice;
    calculate();
    closePriceEditor({ focusButton: true });
  } else if (event.key === 'Enter') {
    event.preventDefault();
    commitPriceEditor({ focusButton: true });
  }
});
el('reset-price').onclick = () => {
  priceEditor.value = '';
  calculate();
  closePriceEditor({ focusButton: true });
};

document.querySelectorAll('[data-market]').forEach(b=>b.onclick=()=>selectMarket(b.dataset.market,true));
['fees','fixedFee'].forEach(id=>el(id).addEventListener('change',saveRates));
el('add-extra').onclick=()=>{addExtra();calculate()};
el('history-search').addEventListener('input',render);el('history-market').addEventListener('change',render);
el('quote-search').addEventListener('input', render);
el('quote-market').addEventListener('change', render);
function resetCalculation() {
  quotes.start();
  editingId = null;
  el('save').textContent = 'Salvar orçamento';
  for (const id of ids) el(id).value = '';
  el('priceOverride').value = '';
  closePriceEditor();
  const defaults = { failure: 10, fees: 0, fixedFee: 0, margin: 30, quantity: 1 };
  for (const [id, value] of Object.entries(defaults)) el(id).value = value;
  costProfile.restore();
  setCostScope(el('labor-scope'), 'unit');
  selectMarket('Venda direta');
  setExtras([]);
  calculate();
}
el('new').onclick = () => {
  resetCalculation();
  page('calc');
};
el('new-quote').onclick = () => {
  resetCalculation();
  quotes.newInFolder();
  page('calc');
};
el('example').onclick=()=>{quotes.start();editingId=null;el('save').textContent='Salvar orçamento';el('priceOverride').value='';closePriceEditor();const ex={name:'Suporte para celular',weight:120,filament:120,days:0,hours:5,minutes:0,machine:1.5,labor:3,failure:10,fees:12,fixedFee:0,margin:30,quantity:1};ids.forEach(id=>el(id).value=ex[id]??0);costProfile.restore(ex);setCostScope(el('labor-scope'),'unit');selectMarket('Venda direta');setExtras([{name:'Embalagem',amount:2}]);calculate()};
el('save').onclick = async () => {
  calculate();
  if (!result.valid) {
    el('error').textContent ||= 'Informe um peso e preço do filamento maiores que zero.';
    return;
  }

  quotes.open(Boolean(editingId));
};
el('quote-form').onsubmit = async event => {
  event.preventDefault();
  const form = el('quote-form');
  if (form.inert) return;
  calculate();
  if (!result.valid) {
    el('quote-error').textContent = 'Confira os valores na calculadora.';
    return;
  }
  form.inert = true;
  const save = el('save');
  save.disabled = true;
  const values = { ...calculationValues(), ...quotes.read() };
  const override = manualPrice();
  if (override !== null) values.priceOverride = String(override);
  const entry = { values, market, extras: extras(), price: result.price, cost: result.cost };
  const savingUser = user;
  const formState = () => JSON.stringify([calculationValues(), market, extras(), priceText(), editingId]);
  const initialFormState = formState();
  try {
    if (user) {
      const path = editingId ? 'calculations/' + editingId : 'calculations';
      await api(path, editingId ? 'PUT' : 'POST', entry);
    } else {
      entry.id = editingId || Date.now() + '-' + Math.random();
      entry.date = new Date().toISOString();
      const remaining = localRecords().filter(record => record.id !== entry.id);
      localStorage.setItem(storage, JSON.stringify([entry, ...remaining]));
    }
    if (savingUser !== user || initialFormState !== formState()) return;
    editingId = null;
    quotes.saved(values);
    save.textContent = 'Salvar orçamento';
    page('orcamentos');
  } catch (error) {
    el('quote-error').textContent = error.message;
  } finally {
    form.inert = false;
    save.disabled = false;
  }
};

el('labor-scope').addEventListener('change', calculate);
configureAuth('login-form', 'login-error', 'login');
configureAuth('register-form', 'register-error', 'register');

el('logout').onclick = async () => {
  const button = el('logout');
  button.disabled = true;
  el('account-error').textContent = '';
  try {
    await api('logout', 'POST', {});
    setUser(null);
    page('inicio');
  } catch (error) {
    el('account-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

function exportHistory(records) {
  const file = new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'kroma-historico.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
el('export-local').onclick = () => exportHistory(localRecords());
el('export-account').onclick = async () => {
  const button = el('export-account');
  button.disabled = true;
  el('history-status').textContent = '';
  try {
    const { records } = await api('calculations');
    exportHistory(records);
  } catch (error) {
    el('history-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
el('import-local').onclick = () => importHistory(localRecords);
el('import-file').onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  importHistory(async () => {
    if (file.size > 2_000_000) throw new Error('Selecione um arquivo de até 2 MB.');
    try {
      return JSON.parse(await file.text());
    } catch {
      throw new Error('Selecione um arquivo JSON de histórico válido.');
    }
  });
};

function orderTotal(price, quantity) {
  return Math.round(price * 100) * quantity / 100;
}

function savedQuantity(item) {
  const count = Number(item.values.quantity);
  return Number.isInteger(count) && count > 0 && count <= 1_000_000 ? count : 1;
}

function isLegacyBatch(item) {
  return Number(item.values.setupCost) > 0;
}

function quantityLabel(count) {
  return count.toLocaleString('pt-BR') + (count === 1 ? ' unidade' : ' unidades');
}

const filamentForm = el('filament-form');
const filamentColor = el('filament-color');
const filamentColorPicker = el('filament-color-picker');
const filamentColorSummary = filamentColorPicker.querySelector('summary');
const filamentSwatches = el('filament-color-swatches');
const presetFilamentColors = [
  ['Amarelo', '#ffd21c'], ['Vermelho', '#df3038'], ['Azul', '#2266d3'],
  ['Preto', '#171719'], ['Branco', '#ffffff'], ['Cinza', '#8b8e97'],
  ['Verde', '#26a05a'], ['Laranja', '#f68628'], ['Roxo', '#6c3cc5'],
  ['Rosa', '#ed75b0'], ['Turquesa', '#20b6bb'], ['Marrom', '#805433']
];

function updateFilamentColor() {
  const color = filamentColor.value;
  el('filament-color-preview').style.backgroundColor = color;
  el('filament-color-code').textContent = color.toUpperCase();
  for (const swatch of filamentSwatches.children) {
    swatch.setAttribute('aria-pressed', String(swatch.dataset.color === color));
  }
}

for (const [name, color] of presetFilamentColors) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'filament-color-option';
  button.dataset.color = color;
  button.style.backgroundColor = color;
  button.title = name;
  button.setAttribute('aria-label', name);
  button.onclick = () => {
    filamentColor.value = color;
    updateFilamentColor();
    filamentColorPicker.open = false;
    filamentColorSummary.focus();
  };
  filamentSwatches.append(button);
}

filamentColor.addEventListener('input', updateFilamentColor);
filamentForm.addEventListener('reset', () => {
  filamentColorPicker.open = false;
  queueMicrotask(updateFilamentColor);
});
filamentColorPicker.addEventListener('keydown', event => {
  if (event.key === 'Escape' && filamentColorPicker.open) {
    event.preventDefault();
    filamentColorPicker.open = false;
    filamentColorSummary.focus();
  }
});
updateFilamentColor();

const filamentEditDialog = el('filament-edit-dialog');
const filamentEditForm = el('filament-edit-form');
const filamentEditInput = el('filament-edit-grams');
const deleteDialog = el('delete-dialog');
const deleteForm = el('delete-form');
const deleteButton = el('delete-submit');
const deleteCancel = el('delete-cancel');
let filamentEdit = null;
let pendingDelete = null;
const guestFilamentsKey = 'kroma-filaments-v1';
let filamentLoad = 0;

function localFilaments() {
  const saved = JSON.parse(localStorage.getItem(guestFilamentsKey) || '[]');
  if (!Array.isArray(saved)) throw new Error('Não foi possível ler o estoque neste navegador.');
  return saved;
}

async function stockRequest(path, method = 'GET', body) {
  if (user) return api(path, method, body);
  try {
    const filaments = localFilaments();
    if (method === 'GET') return { filaments };
    if (method === 'POST') {
      const id = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
      const filament = { id, ...body };
      localStorage.setItem(guestFilamentsKey, JSON.stringify([...filaments, filament]));
      return { filament };
    }
    const id = path.slice('filaments/'.length);
    const filament = filaments.find(item => item.id === id);
    if (!filament) throw new Error();
    if (method === 'DELETE') {
      localStorage.setItem(guestFilamentsKey, JSON.stringify(filaments.filter(item => item.id !== id)));
      return {};
    }
    filament.grams = body.grams;
    if (body.status !== undefined) filament.status = body.status;
    localStorage.setItem(guestFilamentsKey, JSON.stringify(filaments));
    return { filament };
  } catch {
    throw new Error('Não foi possível acessar o estoque neste navegador.');
  }
}

const normalizeFilamentName = name => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
el('filament-search').oninput = () => updateFilamentCounts(true);
el('filament-filter').onchange = () => updateFilamentCounts(true);

function updateFilamentCounts(revealMatches = false) {
  const term = normalizeFilamentName(el('filament-search').value.trim());
  const material = el('filament-filter').value;
  for (const group of ['in-use', 'stored']) {
    const list = el(`filament-${group}-list`);
    const total = list.childElementCount;
    let count = 0;
    for (const card of list.children) {
      card.hidden = !card.dataset.name.includes(term) || Boolean(material && card.dataset.material !== material);
      if (!card.hidden) count++;
    }
    const label = total === 1 ? '1 rolo' : `${total} rolos`;
    el(`filament-${group}-count`).textContent = term || material ? count + ' de ' + label : label;
    list.classList.toggle('no-results', !count);
    list.nextElementSibling.textContent = total ? 'Nenhum rolo encontrado.' :
      group === 'stored' ? 'Nenhum rolo guardado na caixa.' : 'Nenhum rolo em uso.';
    if (revealMatches && count && (term || material)) list.parentElement.open = true;
  }
}

async function refreshFilaments(message = '') {
  const request = ++filamentLoad;
  const list = el('filament-list');
  const status = el('filament-status');
  el('filament-storage').textContent = user ? 'O estoque é salvo na sua conta.' :
    'O estoque sem login fica salvo neste navegador.';
  status.textContent = 'Carregando estoque…';
  list.setAttribute('aria-busy', 'true');
  try {
    const { filaments } = await stockRequest('filaments');
    if (request !== filamentLoad) return;
    const inUse = [];
    const stored = [];
    for (const filament of filaments.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))) {
      (filament.status === 'stored' ? stored : inUse).push(filamentCard(filament));
    }
    el('filament-in-use-list').replaceChildren(...inUse);
    el('filament-stored-list').replaceChildren(...stored);
    updateFilamentCounts();
    status.textContent = message;
  } catch (error) {
    if (request === filamentLoad) status.textContent = error.message;
  } finally {
    if (request === filamentLoad) list.removeAttribute('aria-busy');
  }
}

function filamentCard(filament) {
  const card = document.createElement('article');
  card.className = 'card filament-card';
  card.dataset.filamentId = filament.id;
  card.dataset.name = normalizeFilamentName(filament.name);
  card.dataset.material = filament.material;
  const identity = document.createElement('div');
  identity.className = 'filament-identity';
  const swatch = document.createElement('span');
  swatch.className = 'filament-swatch';
  swatch.style.backgroundColor = filament.color;
  swatch.setAttribute('aria-hidden', 'true');
  const content = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = filament.name;
  const details = document.createElement('p');
  details.textContent = filament.material + ' · ' + filament.color.toUpperCase();
  const statusBadge = document.createElement('span');
  statusBadge.className = 'filament-usage';
  const updateStatus = status => {
    const stored = status === 'stored';
    statusBadge.dataset.status = stored ? 'stored' : 'in_use';
    statusBadge.textContent = stored ? 'Guardado na caixa' : 'Em uso';
    if (card.parentElement) {
      const destination = el(stored ? 'filament-stored-list' : 'filament-in-use-list');
      if (card.parentElement !== destination) {
        const next = [...destination.children].find(item =>
          title.textContent.localeCompare(item.querySelector('h3').textContent, 'pt-BR') < 0);
        destination.insertBefore(card, next || null);
        updateFilamentCounts();
      }
    }
  };
  updateStatus(filament.status);
  content.append(title, details, statusBadge);
  identity.append(swatch, content);

  const balance = document.createElement('div');
  balance.className = 'filament-balance';
  const weight = document.createElement('strong');
  const label = document.createElement('span');
  label.textContent = 'restantes';
  balance.append(weight, label);

  const stockLevel = document.createElement('div');
  stockLevel.className = 'filament-level';
  const meter = document.createElement('div');
  meter.className = 'filament-meter';
  meter.setAttribute('role', 'meter');
  meter.setAttribute('aria-label', 'Nível de filamento de ' + filament.name);
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', '1000');
  const fill = document.createElement('span');
  fill.className = 'filament-meter-fill';
  const percent = document.createElement('span');
  percent.className = 'filament-meter-percent';
  percent.setAttribute('aria-hidden', 'true');
  meter.append(fill, percent);
  const notice = document.createElement('span');
  notice.className = 'filament-level-notice';
  stockLevel.append(meter, notice);
  const updateBalance = grams => {
    const level = Math.min(1000, Math.max(0, Number(grams)));
    const state = level >= 700 ? 'high' : level >= 300 ? 'medium' : 'low';
    const notices = { high: 'Bom', medium: 'Médio', low: 'Ruim' };
    const percentage = (Math.floor(level) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
    weight.textContent = formatFilamentGrams(grams);
    meter.setAttribute('aria-valuenow', String(level));
    meter.setAttribute('aria-valuetext', percentage + ', ' + weight.textContent + ' restantes, referência de 1.000 g');
    stockLevel.dataset.level = state;
    notice.textContent = notices[state];
    fill.style.width = level / 10 + '%';
    percent.textContent = percentage;
  };
  updateBalance(filament.grams);

  const actions = document.createElement('div');
  actions.className = 'filament-actions';
  actions.innerHTML = `
    <button type="button" class="filament-action filament-edit" title="Editar filamento" aria-label="Editar filamento">
      <i class="fi fi-rr-pencil" aria-hidden="true"></i>
    </button>
    <button type="button" class="filament-action filament-delete" title="Excluir filamento" aria-label="Excluir filamento">
      <i class="fi fi-rr-trash" aria-hidden="true"></i>
    </button>
  `;
  const edit = actions.querySelector('.filament-edit');
  edit.onclick = () => {
    filamentEdit = { filament, updateBalance, updateStatus, button: edit, owner: user };
    el('filament-edit-name').textContent = filament.name;
    el('filament-edit-error').textContent = '';
    filamentEditInput.value = String(filament.grams);
    filamentEditForm.elements.status.value = filament.status ?? 'in_use';
    filamentEditDialog.showModal();
    filamentEditInput.select();
  };
  actions.querySelector('.filament-delete').onclick = () => openDeleteDialog({
    screen: 'filamentos',
    label: 'Excluir filamento',
    description: 'Remover “' + filament.name + '” do estoque?',
    remove: () => stockRequest('filaments/' + filament.id, 'DELETE'),
    onDeleted: () => removeFilamentCard(filament.id)
  });
  card.append(identity, balance, actions, stockLevel);
  return card;
}

function formatFilamentGrams(grams) {
  return Number(grams).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' g';
}

function removeFilamentCard(id) {
  const list = el('filament-list');
  const removed = [...list.querySelectorAll('.filament-card')].find(card => card.dataset.filamentId === id);
  const next = removed?.nextElementSibling || removed?.previousElementSibling;
  const restoreFocus = removed?.contains(document.activeElement);
  removed?.remove();
  updateFilamentCounts();
  filamentLoad++;
  list.removeAttribute('aria-busy');
  el('filament-status').textContent = 'Filamento excluído.';
  if (restoreFocus) (next?.querySelector('.filament-edit') || filamentForm.elements.name).focus();
}

function openDeleteDialog({ screen, label, description, remove, onDeleted, heading, destructive = true }) {
  pendingDelete = { screen, remove, onDeleted, owner: user };
  el('delete-heading').textContent = heading || label + '?';
  deleteButton.classList.toggle('danger', destructive);
  deleteButton.classList.toggle('primary', !destructive);
  el('delete-description').textContent = description;
  el('delete-error').textContent = '';
  deleteButton.textContent = label;
  deleteDialog.showModal();
}

deleteCancel.onclick = () => deleteDialog.close();
deleteDialog.addEventListener('cancel', event => {
  if (deleteButton.disabled) event.preventDefault();
});
deleteForm.onsubmit = async event => {
  event.preventDefault();
  const pending = pendingDelete;
  if (!pending || deleteButton.disabled || pending.owner !== user) return;
  deleteButton.disabled = true;
  deleteCancel.disabled = true;
  el('delete-error').textContent = '';
  try {
    await pending.remove();
    if (pending.owner !== user) return;
    if (pending === pendingDelete) deleteDialog.close();
    pending.onDeleted();
  } catch (error) {
    if (pending.owner === user && pending === pendingDelete) {
      el('delete-error').textContent = error.message;
    }
  } finally {
    deleteButton.disabled = false;
    deleteCancel.disabled = false;
  }
};

el('filament-edit-cancel').onclick = () => filamentEditDialog.close();
filamentEditDialog.addEventListener('cancel', event => {
  if (filamentEditForm.querySelector('[type="submit"]').disabled) event.preventDefault();
});
filamentEditForm.onsubmit = async event => {
  event.preventDefault();
  const edit = filamentEdit;
  const button = filamentEditForm.querySelector('[type="submit"]');
  button.disabled = true;
  el('filament-edit-cancel').disabled = true;
  el('filament-edit-error').textContent = '';
  try {
    const { filament } = await stockRequest('filaments/' + edit.filament.id, 'PATCH', {
      grams: filamentEditInput.valueAsNumber, status: filamentEditForm.elements.status.value
    });
    if (edit.owner === user && edit === filamentEdit) {
      edit.filament.grams = filament.grams;
      edit.filament.status = filament.status;
      edit.updateBalance(filament.grams);
      edit.updateStatus(filament.status);
      filamentEditDialog.close();
      edit.button.focus();
      el('filament-status').textContent = 'Filamento atualizado.';
    }
  } catch (error) {
    if (edit.owner === user && edit === filamentEdit) el('filament-edit-error').textContent = error.message;
  } finally {
    button.disabled = false;
    el('filament-edit-cancel').disabled = false;
  }
};

filamentForm.onsubmit = async event => {
  event.preventDefault();
  const fields = filamentForm.elements;
  const name = fields.name.value.trim();
  const errorText = el('filament-form-error');
  if (!name) {
    errorText.textContent = 'Informe o nome do filamento.';
    return;
  }
  const button = filamentForm.querySelector('button');
  const owner = user;
  button.disabled = true;
  errorText.textContent = '';
  try {
    await stockRequest('filaments', 'POST', {
      name, material: fields.material.value, color: fields.color.value, grams: fields.grams.valueAsNumber,
      status: fields.status.value
    });
    if (owner === user) {
      filamentForm.reset();
      await refreshFilaments('Filamento cadastrado.');
    }
  } catch (error) {
    if (owner === user) errorText.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

const costForm = el('cost-form');
const catalogPicker = el('catalog-picker');
const catalogSelect = el('catalog-select');
const catalogPickerStatus = el('catalog-picker-status');
const catalogStorage = 'kroma-cost-catalog-v1';
const unitMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 8 });
const purchaseUnitCost = item => item.total_cents / item.quantity / 100;
let catalogItems = [];
let catalogRequest = 0;
let editingCostId = null;

async function costCatalogRequest(method = 'GET', id, data) {
  const path = id ? `cost-catalog/${id}` : 'cost-catalog';
  if (user) return api(path, method, data);
  const items = JSON.parse(localStorage.getItem(catalogStorage) || '[]');
  if (!Array.isArray(items)) throw new Error('Não foi possível ler os custos deste navegador.');
  if (method === 'GET') return { items };
  if (method === 'POST') {
    const newId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    items.push({ id: newId, ...data });
  } else {
    const index = items.findIndex(item => item.id === id);
    if (index < 0) throw new Error('Custo cadastrado não encontrado.');
    if (method === 'PUT') items[index] = { id, ...data };
    else items.splice(index, 1);
  }
  localStorage.setItem(catalogStorage, JSON.stringify(items));
}

function updateCostPreview() {
  const quantity = costForm.elements.quantity.valueAsNumber;
  const total_cents = Math.round(costForm.elements.total.valueAsNumber * 100);
  el('catalog-unit-price').value = Number.isInteger(quantity) && quantity > 0 && total_cents > 0 ?
    unitMoney.format(purchaseUnitCost({ quantity, total_cents })) : '—';
}

function resetCostForm() {
  editingCostId = null;
  costForm.reset();
  el('cost-form-heading').textContent = 'Cadastrar custo';
  el('cost-save').textContent = 'Cadastrar custo';
  el('cost-cancel').hidden = true;
  el('cost-form-error').textContent = '';
  updateCostPreview();
}

function updateCatalogAddButton() {
  el('catalog-add').disabled = catalogSelect.disabled || !catalogSelect.value;
}

function resetCostCatalog() {
  catalogRequest++;
  catalogItems = [];
  catalogSelect.options.length = 1;
  catalogPicker.reset();
  catalogSelect.disabled = false;
  updateCatalogAddButton();
  catalogPickerStatus.replaceChildren();
  el('catalog-list').replaceChildren();
  el('catalog-status').textContent = '';
  resetCostForm();
}

function catalogCard(item) {
  const card = document.createElement('article');
  card.className = 'card catalog-card';
  card.innerHTML = `<div><h3></h3><p></p></div><div class="catalog-card-price"><span>Por unidade</span><strong></strong></div>
    <div class="catalog-card-actions"><button type="button" class="button secondary">Editar</button><button type="button" class="button secondary catalog-delete">Excluir</button></div>`;
  card.querySelector('h3').textContent = item.name;
  card.querySelector('p').textContent = `${item.quantity.toLocaleString('pt-BR')} un. · ${money(item.total_cents / 100)} pagos`;
  card.querySelector('strong').textContent = unitMoney.format(purchaseUnitCost(item));
  const [edit, remove] = card.querySelectorAll('button');
  edit.onclick = () => {
    editingCostId = item.id;
    costForm.elements.name.value = item.name;
    costForm.elements.quantity.value = item.quantity;
    costForm.elements.total.value = item.total_cents / 100;
    el('cost-form-heading').textContent = 'Editar custo';
    el('cost-save').textContent = 'Salvar alterações';
    el('cost-cancel').hidden = false;
    el('cost-form-error').textContent = '';
    updateCostPreview();
    costForm.elements.name.focus();
  };
  remove.onclick = () => openDeleteDialog({
    screen: 'custos', label: 'Excluir custo', description: `Remover “${item.name}” da aba Custos?`,
    remove: () => costCatalogRequest('DELETE', item.id),
    onDeleted: () => {
      if (editingCostId === item.id) resetCostForm();
      costForm.elements.name.focus();
      refreshCostCatalog('Custo excluído.');
    }
  });
  return card;
}

async function refreshCostCatalog(message = '') {
  const request = ++catalogRequest;
  const status = el('catalog-status');
  status.textContent = 'Carregando custos…';
  catalogPickerStatus.textContent = status.textContent;
  catalogSelect.disabled = true;
  updateCatalogAddButton();
  try {
    const { items } = await costCatalogRequest();
    if (request !== catalogRequest) return;
    catalogItems = items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const selected = catalogSelect.value;
    catalogSelect.options.length = 1;
    for (const item of catalogItems) {
      catalogSelect.add(new Option(`${item.name} · ${unitMoney.format(purchaseUnitCost(item))} / un.`, item.id));
    }
    if (catalogItems.some(item => item.id === selected)) catalogSelect.value = selected;
    el('catalog-list').replaceChildren(...catalogItems.map(catalogCard));
    status.textContent = message || (catalogItems.length ? '' : 'Nenhum custo cadastrado.');
    catalogPickerStatus.replaceChildren();
    if (!catalogItems.length) {
      const link = document.createElement('a');
      link.href = '#custos';
      link.textContent = 'Cadastrar um insumo na aba Custos';
      catalogPickerStatus.append(link);
    }
    catalogSelect.disabled = !catalogItems.length;
  } catch (error) {
    if (request !== catalogRequest) return;
    status.textContent = error.message;
    catalogPickerStatus.textContent = error.message;
  } finally {
    if (request === catalogRequest) updateCatalogAddButton();
  }
}

costForm.addEventListener('input', updateCostPreview);
el('cost-cancel').onclick = resetCostForm;
costForm.onsubmit = async event => {
  event.preventDefault();
  const fields = costForm.elements;
  const errorText = el('cost-form-error');
  const name = fields.name.value.trim();
  if (!name) {
    errorText.textContent = 'Informe o nome do insumo.';
    fields.name.focus();
    return;
  }
  const id = editingCostId;
  const owner = user;
  const save = el('cost-save');
  save.disabled = true;
  errorText.textContent = '';
  try {
    await costCatalogRequest(id ? 'PUT' : 'POST', id, {
      name, quantity: fields.quantity.valueAsNumber, total_cents: Math.round(fields.total.valueAsNumber * 100)
    });
    if (owner !== user) return;
    resetCostForm();
    await refreshCostCatalog(id ? 'Custo atualizado.' : 'Custo cadastrado.');
  } catch (error) {
    if (owner === user) errorText.textContent = error.message;
  } finally {

    save.disabled = false;
  }
};

catalogSelect.onchange = updateCatalogAddButton;
catalogPicker.onsubmit = event => {
  event.preventDefault();
  const item = catalogItems.find(entry => entry.id === catalogSelect.value);
  if (!item || catalogSelect.disabled) return;
  if (extras().length >= 200) {
    catalogPickerStatus.textContent = 'Remova um custo adicional antes de adicionar outro.';
    return;
  }
  const quantity = catalogPicker.elements.quantity.valueAsNumber;
  const amount = item.total_cents * quantity / item.quantity / 100;
  addExtra({ name: item.name, amount, scope: 'unit' });
  calculate();
  catalogPickerStatus.textContent = `${item.name} adicionado por peça.`;
};

async function start() {
  let session = null;
  if (!serverAvailable) {
    accountStartupError = openServerMessage;
  } else {
    try {
      const { supabase } = await api('config');
      if (supabase) cloudRequest = await connectSupabase(supabase);
    } catch (error) {
      accountStartupError = error.message;
    }
    if (!accountStartupError) {
      try {
        session = (await api('session')).user;
      } catch (error) {
        el('login-error').textContent = error.message;
      }
    }
  }
  if (accountStartupError) {
    el('login-error').textContent = accountStartupError;
    el('register-error').textContent = accountStartupError;
  }
  setUser(session);
  if (!session) costProfile.load();
  calculate();
  window.addEventListener('hashchange', showPage);
  showPage();
}

const quotes = initQuotes({ el, api, getUser: () => user, records, render, money, savedQuantity, orderTotal });
const costProfile = initCostProfile({ el, calculate, money, api, getUser: () => user, key: () => 'kroma-costs-v1:' + (user?.email || 'guest') });
const inventory = initInventory({ api, getUser: () => user, openDeleteDialog });
const administration = typeof initAdministration === 'function' ?
  initAdministration({
    inventory,
    api,
    getUser: () => user,
    openDeleteDialog,
    loadCalculations: async () => user ? (await api('calculations')).records : localRecords()
  }) : null;
const orders = initOrders({ api, getUser: () => user, money });
const products = initProducts({ api, getUser: () => user, openDeleteDialog });
start();


