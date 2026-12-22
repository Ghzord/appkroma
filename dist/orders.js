'use strict';

function initOrders({ api, getUser, money, openDeleteDialog }) {
  const stages = {
    pending: 'A produzir', producing: 'Em produção', ready: 'Pronto para envio',
    shipped: 'Enviado', delivered: 'Entregue', cancelled: 'Cancelado'
  };
  const payment = paid => paid ? 'Pago' : 'Pagamento pendente';
  const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const storage = 'kroma-orders-v1';
  const get = id => document.getElementById('orders-' + id);
  const form = get('form');
  const fields = form.elements;
  const error = get('error');
  const status = get('status');
  const stageFilter = get('stage-filter');
  const paymentFilter = get('payment-filter');
  let records = [];
  let editing = null;
  let accountVersion = 0;
  let requestVersion = 0;
  let saving = false;

  for (const [value, label] of Object.entries(stages)) {
    fields.stage.add(new Option(label, value));
    stageFilter.add(new Option(label, value));
  }

  function localOrders() {
    const values = JSON.parse(localStorage.getItem(storage) || '[]');
    if (!Array.isArray(values)) throw new Error('Não foi possível ler os pedidos deste navegador.');
    return values;
  }

  function formatTime(value) {
    return date.format(new Date(value));
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function edit(order) {
    const editor = element('form', '', 'orders-editor');
    editor.setAttribute('aria-label', 'Editar pedido: ' + order.product);
    const inputs = form.querySelector('.orders-fields').cloneNode(true);
    editor.append(inputs);
    for (const name of ['product', 'customer', 'reference', 'quantity', 'stage', 'paid']) {
      editor.elements[name].value = String(order[name]);
    }
    editor.elements.total.value = order.total_cents === null ? '' : (order.total_cents / 100).toFixed(2);
    const feedback = element('p', '', 'error');
    feedback.setAttribute('role', 'alert');
    const actions = element('div', '', 'orders-actions');
    const save = element('button', 'Salvar alterações', 'button primary');
    save.type = 'submit';
    const cancel = element('button', 'Cancelar', 'button secondary');
    cancel.type = 'button';
    cancel.addEventListener('click', () => closeEditor(order.id));
    actions.append(save, cancel);
    editor.append(feedback, actions);
    editor.addEventListener('submit', event => {
      event.preventDefault();
      submit(editor, order, feedback, [save, cancel]);
    });
    editing = { order, editor };
    render();
    editor.elements.product.focus();
  }

  function closeEditor(id) {
    editing = null;
    render();
    document.getElementById('orders-edit-' + id)?.focus();
  }

  function confirmRemoval(order) {
    if (saving) return;
    openDeleteDialog({
      screen: 'pedidos', label: 'Excluir pedido',
      description: `Excluir o pedido de “${order.product}”${order.customer ? ' para ' + order.customer : ''}? O histórico deste pedido também será apagado. Esta ação não pode ser desfeita.`,
      remove: async () => {
        if (getUser()) return api('orders/' + order.id, 'DELETE', { revision: order.revision });
        const saved = localOrders();
        const index = saved.findIndex(item => item.id === order.id && item.revision === order.revision);
        if (index < 0) throw new Error('Pedido alterado ou excluído. Atualize a lista.');
        saved.splice(index, 1);
        localStorage.setItem(storage, JSON.stringify(saved));
      },
      onDeleted: () => {
        records = records.filter(item => item.id !== order.id);
        render();
        return refresh();
      }
    });
  }

  function render() {
    const list = get('list');
    list.replaceChildren();
    const visible = records.filter(order => (!stageFilter.value || stageFilter.value === order.stage)
      && (!paymentFilter.value || paymentFilter.value === String(order.paid)));
    if (!visible.length) {
      list.append(element('p', records.length ? 'Nenhum pedido corresponde aos filtros.' : 'Nenhum pedido cadastrado.', 'orders-empty'));
      return;
    }
    for (const order of visible) {
      const row = element('article', '', 'orders-row');
      row.dataset.stage = order.stage;
      const heading = element('div', '', 'orders-card-heading');
      const identity = element('div');
      const meta = element('p', order.reference ? 'Pedido ' + order.reference : 'Pedido', 'orders-reference');
      const time = element('time', formatTime(order.created_at));
      time.dateTime = order.created_at;
      meta.append(time);
      identity.append(meta, element('h3', order.product));
      const button = element('button', 'Editar', 'button secondary');
      button.type = 'button';
      button.id = 'orders-edit-' + order.id;
      button.setAttribute('aria-label', 'Editar pedido: ' + order.product);
      button.addEventListener('click', () => { if (!saving) edit(order); });
      const isEditing = editing?.order.id === order.id;
      heading.append(identity);
      if (!isEditing) {
        const actions = element('div', '', 'orders-actions');
        const remove = element('button', 'Excluir', 'button secondary supply-delete');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Excluir pedido: ' + order.product);
        remove.addEventListener('click', () => confirmRemoval(order));
        actions.append(button, remove);
        heading.append(actions);
      }
      const labels = element('div', '', 'orders-badges');
      labels.append(element('span', stages[order.stage], 'orders-stage-badge'),
        element('span', payment(order.paid), order.paid ? 'orders-paid' : 'orders-unpaid'));
      row.append(heading, labels);
      if (isEditing) {
        row.append(editing.editor);
        list.append(row);
        continue;
      }
      const details = element('dl', '', 'orders-details');
      const attributes = [
        ['Cliente', order.customer || '—'],
        ['Quantidade', order.quantity + ' un.'],
        ['Valor total', order.total_cents === null ? '—' : money(order.total_cents / 100)]
      ];
      for (const [label, value] of attributes) {
        const detail = element('div');
        detail.append(element('dt', label), element('dd', value));
        details.append(detail);
      }
      const timeline = element('details');
      timeline.append(element('summary', 'Histórico do pedido'));
      const entries = element('ol');
      for (const event of [...order.history].reverse()) {
        const entry = element('li');
        const time = element('time', formatTime(event.at));
        time.dateTime = event.at;
        entry.append(time, element('span', stages[event.stage] + ' · ' + payment(event.paid)));
        entries.append(entry);
      }
      timeline.append(entries);
      row.append(details, timeline);
      list.append(row);
    }
  }

  async function refresh() {
    const version = ++requestVersion;
    const account = getUser();
    status.textContent = 'Carregando pedidos…';
    try {
      const result = account ? (await api('orders')).orders : localOrders();
      if (version !== requestVersion) return;
      records = result;
      render();
      status.textContent = account ? '' : 'Sem conta, os pedidos ficam neste navegador.';
    } catch (failure) {
      if (version === requestVersion) status.textContent = failure.message;
    }
  }

  function saveLocally(data, current) {
    const saved = localOrders();
    const index = current ? saved.findIndex(order => order.id === current.id) : -1;
    const latest = saved[index];
    if (current && latest?.revision !== current.revision) {
      throw new Error('Este pedido mudou em outra aba. Atualize a lista antes de editar novamente.');
    }
    const at = new Date().toISOString();
    const event = { at, stage: data.stage, paid: data.paid };
    if (current) {
      const changed = latest.stage !== data.stage || latest.paid !== data.paid;
      saved[index] = { ...latest, ...data, revision: latest.revision + 1,
        history: changed ? [...latest.history, event] : latest.history };
    } else {
      saved.unshift({ ...data, id: crypto.randomUUID(), created_at: at, revision: 0, history: [event] });
    }
    localStorage.setItem(storage, JSON.stringify(saved));
  }

  async function submit(source, current, feedback, buttons) {
    if (saving) return;
    const fields = source.elements;
    const product = fields.product.value.trim();
    if (!product) {
      feedback.textContent = 'Informe o nome do produto.';
      fields.product.focus();
      return;
    }
    const data = {
      product, customer: fields.customer.value.trim(), reference: fields.reference.value.trim(),
      quantity: fields.quantity.valueAsNumber, total_cents: fields.total.value === '' ? null : Math.round(fields.total.valueAsNumber * 100),
      stage: fields.stage.value, paid: fields.paid.value === 'true'
    };
    const account = getUser();
    const version = accountVersion;
    saving = true;
    buttons.forEach(button => { button.disabled = true; });
    feedback.textContent = '';
    try {
      if (account && current) await api('orders/' + current.id, 'PUT', { ...data, revision: current.revision });
      else if (account) await api('orders', 'POST', data);
      else saveLocally(data, current);
      if (version !== accountVersion) return;
      if (current) editing = null;
      else form.reset();
      await refresh();
      if (version === accountVersion && (!status.textContent || !account)) {
        status.textContent = (current ? 'Pedido atualizado.' : 'Pedido cadastrado.') +
          (account ? '' : ' Salvo neste navegador.');
      }
      if (version === accountVersion && current) document.getElementById('orders-edit-' + current.id)?.focus();
    } catch (failure) {
      if (version === accountVersion) feedback.textContent = failure.message;
    } finally {
      if (version === accountVersion) {
        buttons.forEach(button => { button.disabled = false; });
        saving = false;
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(form, null, error, [get('save')]);
  });
  get('refresh').addEventListener('click', refresh);
  stageFilter.addEventListener('change', render);
  paymentFilter.addEventListener('change', render);
  return {
    refresh,
    reset() {
      accountVersion++;
      requestVersion++;
      records = [];
      stageFilter.value = '';
      paymentFilter.value = '';
      editing = null;
      form.reset();
      error.textContent = '';
      saving = false;
      get('save').disabled = false;
      render();
      status.textContent = '';
    }
  };
}
