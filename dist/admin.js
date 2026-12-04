'use strict';

function initAdministration({ api, getUser, openDeleteDialog, loadCalculations }) {
  const el = id => document.getElementById(id);
  const root = el('administracao');
  const monthInput = el('admin-month');
  const status = el('admin-status');
  const goalForm = el('admin-goal-form');
  const entryForm = el('admin-entry-form');
  const entryDialog = el('admin-entry-dialog');
  const entryError = el('admin-entry-error');
  const historyCost = el('admin-history-cost');
  const historyCostStatus = el('admin-history-cost-status');
  const guestKey = 'kroma-admin-v1';
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const formatMoney = cents => currency.format(cents / 100);
  const formatNumber = number => number.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const integerCents = input => Math.round(input.valueAsNumber * 100);
  const isMonth = value => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) && value >= '1900-01' && value <= '9998-12';
  let entries = [];
  let editing = null;
  let displayRequest = 0;
  let availableCosts = [];

  function today() {
    const date = new Date();
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
  }

  async function request(path, method = 'GET', body) {
    if (getUser()) return api(path, method, body);
    const entries = JSON.parse(localStorage.getItem(guestKey) || '[]');
    if (method === 'GET') {
      const period = path.slice('admin/'.length);
      return { records: entries.filter(entry => entry.entry_date.startsWith(period + '-')) };
    }
    const goal = path.startsWith('admin/goal/');
    const period = path.slice('admin/goal/'.length);
    const id = goal ? 'goal-' + period : method === 'POST' ?
      (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random()) : path.slice('admin/'.length);
    const remaining = entries.filter(entry => entry.id !== id);
    if (method === 'DELETE') {
      localStorage.setItem(guestKey, JSON.stringify(remaining));
      return {};
    }
    const entry = goal ? {
      id, kind: 'goal', entry_date: period + '-01', name: 'Meta de faturamento',
      amount_cents: body.amount_cents, unit_cost_cents: 0, quantity: 1
    } : { id, ...body };
    localStorage.setItem(guestKey, JSON.stringify([...remaining, entry]));
    return {};
  }

  function showTab(tab) {
    for (const panel of root.querySelectorAll('[data-admin-panel]')) panel.hidden = panel.dataset.adminPanel !== tab;
    for (const button of root.querySelectorAll('.admin-tabs button')) {
      button.setAttribute('aria-pressed', String(button.dataset.adminTab === tab));
    }
  }

  function clearMetrics() {
    for (const id of ['revenue', 'cost', 'profit', 'orders', 'items-cost', 'expenses-total', 'net']) {
      el('admin-' + id).textContent = '—';
    }
    el('admin-profit').classList.remove('is-loss');
    el('admin-net').classList.remove('is-loss');
    el('admin-margin').textContent = 'Margem: —';
    el('admin-units').textContent = 'Unidades vendidas: —';
    el('admin-goal-caption').textContent = '';
    el('admin-goal-detail').textContent = '';
    el('admin-goal-progress').value = 0;
    goalForm.elements.amount.value = '';
    el('admin-sales-list').replaceChildren();
    el('admin-expenses-list').replaceChildren();
  }

  function render() {
    const sales = entries.filter(entry => entry.kind === 'sale');
    const expenses = entries.filter(entry => entry.kind === 'expense');
    const goal = entries.find(entry => entry.kind === 'goal');
    const revenue = sales.reduce((sum, sale) => sum + sale.amount_cents * sale.quantity, 0);
    const itemsCost = sales.reduce((sum, sale) => sum + sale.unit_cost_cents * sale.quantity, 0);
    const expensesTotal = expenses.reduce((sum, expense) => sum + expense.amount_cents, 0);
    const cost = itemsCost + expensesTotal;
    const profit = revenue - cost;
    const units = sales.reduce((sum, sale) => sum + sale.quantity, 0);
    for (const [id, cents] of Object.entries({
      revenue, cost, profit, 'items-cost': itemsCost, 'expenses-total': expensesTotal, net: profit
    })) el('admin-' + id).textContent = formatMoney(cents);
    el('admin-profit').classList.toggle('is-loss', profit < 0);
    el('admin-net').classList.toggle('is-loss', profit < 0);
    el('admin-margin').textContent = 'Margem: ' + (revenue ? formatNumber(profit / revenue * 100) + '%' : '—');
    el('admin-orders').textContent = formatNumber(sales.length) + (sales.length === 1 ? ' pedido' : ' pedidos');
    el('admin-units').textContent = 'Unidades vendidas: ' + formatNumber(units);
    const progress = goal ? revenue / goal.amount_cents * 100 : 0;
    el('admin-goal-progress').value = Math.min(progress, 100);
    const goalText = goal ? formatMoney(revenue) + ' de ' + formatMoney(goal.amount_cents) +
      ' · ' + formatNumber(progress) + '%' : 'Defina um valor para acompanhar sua meta.';
    el('admin-goal-caption').textContent = goalText;
    el('admin-goal-detail').textContent = goalText;
    goalForm.elements.amount.value = goal ? String(goal.amount_cents / 100) : '';
    renderList('sales', sales, 'Nenhuma venda registrada neste mês.');
    renderList('expenses', expenses, 'Nenhuma despesa registrada neste mês.');
  }

  function renderList(type, records, emptyMessage) {
    const list = el('admin-' + type + '-list');
    const sorted = records.slice().sort((a, b) => b.entry_date.localeCompare(a.entry_date) || a.name.localeCompare(b.name, 'pt-BR'));
    list.replaceChildren();
    if (!sorted.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-empty';
      empty.textContent = emptyMessage;
      list.append(empty);
      return;
    }
    for (const record of sorted) {
      const sale = record.kind === 'sale';
      const row = document.createElement('article');
      row.className = sale ? 'admin-entry admin-entry-sale' : 'admin-entry';
      const info = document.createElement('div');
      info.className = 'admin-entry-info';
      const name = document.createElement('h3');
      name.textContent = record.name;
      const detail = document.createElement('p');
      const date = document.createElement('time');
      date.dateTime = record.entry_date;
      date.textContent = record.entry_date.split('-').reverse().join('/');
      detail.append(date);
      if (sale) {
        const quantity = document.createElement('span');
        quantity.textContent = formatNumber(record.quantity) + ' un.';
        const cost = document.createElement('span');
        cost.textContent = 'Custo: ' + formatMoney(record.unit_cost_cents * record.quantity);
        detail.append(quantity, cost);
      }
      info.append(name, detail);
      const total = document.createElement('div');
      total.className = 'admin-entry-total';
      if (sale) {
        const label = document.createElement('span');
        label.textContent = 'Total da venda';
        total.append(label);
      }
      const value = document.createElement('strong');
      value.textContent = formatMoney(record.amount_cents * record.quantity);
      total.append(value);
      const actions = document.createElement('div');
      actions.className = 'admin-entry-actions';
      actions.innerHTML = '<button type="button" class="filament-action" title="Editar lançamento" aria-label="Editar lançamento"><i class="fi fi-rr-pencil" aria-hidden="true"></i></button>' +
        '<button type="button" class="filament-action filament-delete" title="Excluir lançamento" aria-label="Excluir lançamento"><i class="fi fi-rr-trash" aria-hidden="true"></i></button>';
      const [edit, remove] = actions.children;
      edit.onclick = () => showEntryForm(record.kind, record);
      remove.onclick = () => {
        const label = record.kind === 'sale' ? 'Excluir venda' : 'Excluir despesa';
        openDeleteDialog({
          screen: 'administracao', label, description: 'Remover “' + record.name + '” da Administração?',
          remove: () => request('admin/' + record.id, 'DELETE'),
          onDeleted: () => { void refresh(record.kind === 'sale' ? 'Venda excluída.' : 'Despesa excluída.'); }
        });
      };
      row.append(info, total, actions);
      list.append(row);
    }
  }

  async function refresh(message = '') {
    const current = ++displayRequest;
    const period = monthInput.value;
    el('admin-storage').textContent = getUser() ? 'Lançamentos salvos na sua conta.' :
      'Sem login, os lançamentos ficam salvos neste navegador.';
    clearMetrics();
    if (!isMonth(period)) {
      status.textContent = 'Selecione um mês válido para consultar os lançamentos.';
      return;
    }
    status.textContent = 'Carregando administração…';
    try {
      const data = await request('admin/' + period);
      if (current !== displayRequest) return;
      entries = data.records;
      render();
      status.textContent = message;
    } catch (error) {
      if (current === displayRequest) status.textContent = error.message;
    }
  }

  function showEntryForm(kind, record) {
    const period = monthInput.value;
    if (!isMonth(period)) {
      status.textContent = 'Selecione um mês válido antes de registrar um lançamento.';
      monthInput.focus();
      return;
    }
    editing = { kind, id: record?.id, owner: getUser() };
    const sale = kind === 'sale';
    const fields = entryForm.elements;
    el('admin-entry-title').textContent = sale ? (record ? 'Editar venda' : 'Nova venda') :
      (record ? 'Editar despesa' : 'Nova despesa');
    el('admin-amount-label').textContent = sale ? 'Preço por peça' : 'Valor';
    el('admin-sale-fields').hidden = !sale;
    el('admin-cost-history').hidden = !sale;
    fields.quantity.disabled = !sale;
    fields.cost.disabled = !sale;
    fields.name.value = record?.name ?? '';
    fields.entry_date.value = record?.entry_date ?? (today().startsWith(period) ? today() : period + '-01');
    fields.amount.value = record ? record.amount_cents / 100 : '';
    fields.quantity.value = record?.quantity ?? 1;
    fields.cost.value = (record?.unit_cost_cents ?? 0) / 100;
    entryError.textContent = '';
    entryDialog.showModal();
    if (sale) void loadHistoryCosts(editing);
  }

  async function loadHistoryCosts(pending) {
    availableCosts = [];
    historyCost.replaceChildren(new Option('Selecionar cálculo salvo', ''));
    historyCost.disabled = true;
    historyCostStatus.textContent = 'Carregando cálculos do Histórico…';
    try {
      const records = await loadCalculations();
      if (editing !== pending || pending.owner !== getUser() || !entryDialog.open) return;
      availableCosts = records.filter(record => Number.isFinite(record.cost) && record.cost >= 0 && record.cost <= 1_000_000)
        .map(record => ({ name: record.values?.name?.trim() || 'Produto sem nome', date: new Date(record.date), cents: Math.round(record.cost * 100) }));
      for (const [index, record] of availableCosts.entries()) {
        const date = Number.isFinite(record.date.getTime()) ? ' · ' + record.date.toLocaleDateString('pt-BR') : '';
        historyCost.add(new Option(record.name + ' · ' + formatMoney(record.cents) + date, String(index)));
      }
      historyCost.disabled = !availableCosts.length;
      historyCostStatus.textContent = availableCosts.length ? 'A seleção preenche o custo por peça.' :
        'Nenhum cálculo salvo disponível. Digite o custo por peça.';
    } catch (error) {
      if (editing === pending && pending.owner === getUser() && entryDialog.open) {
        historyCostStatus.textContent = 'Não foi possível carregar o Histórico. Digite o custo por peça.';
      }
    }
  }

  historyCost.addEventListener('change', () => {
    if (!historyCost.value) return;
    const record = availableCosts[Number(historyCost.value)];
    if (record) entryForm.elements.cost.value = (record.cents / 100).toFixed(2);
  });
  entryForm.elements.cost.addEventListener('input', () => { historyCost.value = ''; });

  monthInput.value = today().slice(0, 7);
  monthInput.addEventListener('change', () => refresh());
  for (const button of root.querySelectorAll('[data-admin-tab]')) button.onclick = () => showTab(button.dataset.adminTab);
  for (const button of root.querySelectorAll('[data-admin-new]')) button.onclick = () => showEntryForm(button.dataset.adminNew);
  const entrySave = entryForm.querySelector('[type="submit"]');
  const entryCancel = el('admin-entry-cancel');
  entryCancel.onclick = () => entryDialog.close();
  entryDialog.addEventListener('cancel', event => {
    if (entrySave.disabled) event.preventDefault();
  });
  entryForm.onsubmit = async event => {
    event.preventDefault();
    const pending = editing;
    const fields = entryForm.elements;
    const name = fields.name.value.trim();
    if (!pending || pending.owner !== getUser() || entrySave.disabled) return;
    if (!name) {
      entryError.textContent = 'Informe uma descrição para o lançamento.';
      return;
    }
    const sale = pending.kind === 'sale';
    const entry = {
      kind: pending.kind, name, entry_date: fields.entry_date.value,
      amount_cents: integerCents(fields.amount), unit_cost_cents: sale ? integerCents(fields.cost) : 0,
      quantity: sale ? fields.quantity.valueAsNumber : 1
    };
    entrySave.disabled = entryCancel.disabled = true;
    entryError.textContent = '';
    try {
      await request(pending.id ? 'admin/' + pending.id : 'admin', pending.id ? 'PUT' : 'POST', entry);
      if (pending !== editing || pending.owner !== getUser()) return;
      entryDialog.close();
      if (root.hidden) return;
      monthInput.value = entry.entry_date.slice(0, 7);
      showTab(sale ? 'sales' : 'expenses');
      await refresh(sale ? 'Venda salva.' : 'Despesa salva.');
    } catch (error) {
      if (pending === editing && pending.owner === getUser()) entryError.textContent = error.message;
    } finally {
      entrySave.disabled = entryCancel.disabled = false;
    }
  };

  goalForm.onsubmit = async event => {
    event.preventDefault();
    const period = monthInput.value;
    if (!isMonth(period)) return;
    const owner = getUser();
    const submit = goalForm.querySelector('button');
    submit.disabled = true;
    status.textContent = '';
    try {
      await request('admin/goal/' + period, 'PUT', { amount_cents: integerCents(goalForm.elements.amount) });
      if (owner === getUser() && monthInput.value === period) await refresh('Meta salva.');
    } catch (error) {
      if (owner === getUser() && monthInput.value === period) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  };

  return {
    refresh,
    close: () => entryDialog.close(),
    reset() {
      displayRequest++;
      editing = null;
      entries = [];
      entryDialog.close();
      clearMetrics();
      showTab('overview');
      status.textContent = '';
    }
  };
}
