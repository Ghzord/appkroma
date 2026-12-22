'use strict';

// One local write commits both the sale and the new balances.
const guestLedger = {
  read() { return JSON.parse(localStorage.getItem('kroma-admin-v1') || '[]'); },
  save(rows) { localStorage.setItem('kroma-admin-v1', JSON.stringify(rows)); },
  adjust(rows, before = {}, after = {}) {
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const item = rows.find(row => row.kind === 'supply' && row.id === id);
      if (!item) throw Error('Item de estoque não encontrado. Reabra a venda.');
      const delta = (before[id] || 0) - (after[id] || 0);
      if (item.archived && delta < 0) throw Error('Item arquivado. Reative-o antes de usar mais unidades.');
      if (item.quantity + delta < 0) throw Error('Estoque insuficiente para ' + item.name + '.');
      item.quantity += delta;
      if (delta) item.revision++;
    }
  }
};

async function readPhoto(file, size = 800) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/webp', 0.8);
}

function initInventory({ api, getUser, openDeleteDialog }) {
  const el = id => document.getElementById(id);
  const form = el('supply-form'), fields = form.elements;
  const save = form.querySelector('.primary'), cancel = form.querySelector('[type=reset]');
  const message = form.querySelector('.error'), status = el('supply-status');
  const search = el('supply-search'), filter = el('supply-filter'), list = el('supply-list');
  const archives = el('supply-archives');
  function updateHeading() {
    const archived = filter.value === 'archived';
    el('supply-title').textContent = archived ? 'Itens arquivados' : 'Itens em estoque';
    archives.textContent = archived ? 'Voltar ao estoque' : 'Arquivados (' + records.filter(item => item.archived).length + ')';
  }
  archives.onclick = () => {
    filter.value = filter.value === 'archived' ? '' : 'archived';
    search.value = '';
    render();
  };
  const picker = el('supply-picker'), usage = el('usage-list'), hint = el('usage-hint');
  let records = [], editing = null, photo = '', imageVersion = 0, version = 0, saleVersion = 0;
  let options = [], ready = false;

  async function load(summary = false) {
    const rows = getUser() ? await api(summary ? 'inventory/options' : 'inventory') :
      guestLedger.read().filter(row => row.kind === 'supply');
    return rows.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  function setPhoto(src) {
    photo = src;
    const img = el('supply-preview');
    img.hidden = !src;
    if (src) img.src = src;
    else img.removeAttribute('src');
    el('supply-photo-action').textContent = src ? 'Trocar foto' : 'Adicionar foto';
  }
  fields.photo.onchange = async () => {
    const file = fields.photo.files[0];
    if (!file) return;
    const token = ++imageVersion;
    save.disabled = true;
    message.textContent = '';
    try {
      const result = await readPhoto(file, 480);
      if (token === imageVersion) setPhoto(result);
    } catch {
      if (token === imageVersion) message.textContent = 'Escolha uma imagem JPG, PNG ou WebP válida.';
    } finally {
      if (token === imageVersion) save.disabled = false;
    }
  };
  form.onreset = () => {
    imageVersion++;
    editing = null;
    setPhoto('');
    message.textContent = '';
    save.disabled = false;
    form.querySelector('h2').textContent = 'Novo item';
    save.textContent = 'Cadastrar item';
    cancel.hidden = true;
  };
  function edit(item) {
    form.reset();
    editing = item;
    fields.namedItem('item').value = item.name;
    fields.description.value = item.description;
    fields.quantity.value = item.quantity;
    setPhoto(item.photo);
    form.querySelector('h2').textContent = 'Editar item';
    save.textContent = 'Salvar alterações';
    cancel.hidden = false;
    fields.namedItem('item').focus();
    form.scrollIntoView({ block: 'nearest' });
  }
  const linked = (rows, item) => rows.some(row => row.kind === 'sale' && row.materials?.[item.id]);
  async function confirmRemoval(item, button) {
    const token = version;
    button.disabled = true;
    let archive = false;
    try {
      if (!item.archived) archive = getUser() ? (await api('inventory/' + item.id + '/linked')).linked :
        linked(guestLedger.read(), item);
    } catch (err) {
      if (token === version) status.textContent = err.message;
      return;
    } finally { button.disabled = false; }
    if (token !== version || el('estoque').hidden || !button.isConnected) return;
    const restore = Boolean(item.archived);
    openDeleteDialog({
      screen: 'estoque', label: restore ? 'Reativar' : archive ? 'Arquivar' : 'Excluir item',
      heading: archive ? 'Item vinculado a vendas' : restore ? 'Reativar item?' : 'Excluir item?',
      destructive: !archive && !restore,
      description: archive
        ? '“' + item.name + '” já foi usado em vendas. Excluí-lo impediria a devolução correta dos materiais ao editar ou cancelar essas vendas. Arquive o item para manter o histórico e o saldo. Ele sairá do estoque ativo e das novas vendas.'
        : restore ? '“' + item.name + '” voltará ao estoque ativo e ficará disponível para novas vendas.'
        : 'Excluir “' + item.name + '” do estoque? Esta ação não pode ser desfeita.',
      remove: async () => {
        if (getUser() && (archive || restore)) return api('inventory/' + item.id, 'PATCH', { revision: item.revision, archived: archive });
        if (getUser()) return api('inventory/' + item.id, 'DELETE', { revision: item.revision });
        const rows = guestLedger.read();
        const current = rows.find(row => row.kind === 'supply' && row.id === item.id);
        if (!current || current.revision !== item.revision) throw Error('Item alterado. Atualize a lista e tente novamente.');
        if (archive || restore) {
          current.archived = archive;
          current.revision++;
          return guestLedger.save(rows);
        }
        if (linked(rows, item)) throw Error('O item foi usado em uma venda. Reabra a confirmação para arquivá-lo.');
        guestLedger.save(rows.filter(row => row !== current));
      },
      onDeleted: () => {
        if (editing?.id === item.id) form.reset();
        if (restore) filter.value = '';
        refresh();
      }
    });
  }
  function render() {
    updateHeading();
    list.replaceChildren();
    const term = normalizeFilamentName(search.value.trim());
    for (const item of records) {
      const n = item.quantity;
      if (!normalizeFilamentName(item.name).includes(term)) continue;
      if (Boolean(item.archived) !== (filter.value === 'archived')) continue;
      if (filter.value && !({ available: n > 0, low: n > 0 && n <= 5, empty: !n, archived: true })[filter.value]) continue;
      const card = document.createElement('article');
      card.className = 'card';
      card.innerHTML = '<div><h3></h3><p></p></div><strong></strong><span class="orders-actions"><button type="button" class="button secondary">Editar</button><button type="button" class="button secondary supply-delete">Excluir</button></span>';
      if (item.photo) {
        const image = new Image();
        image.src = item.photo;
        image.alt = item.name;
        card.prepend(image);
      }
      card.querySelector('h3').textContent = item.name;
      card.querySelector('p').textContent = item.description;
      const badge = card.querySelector('strong');
      badge.textContent = n ? n.toLocaleString('pt-BR') + ' un.' : 'Esgotado';
      badge.className = !n ? 'empty-stock' : n <= 5 ? 'low' : '';
      card.querySelector('button').onclick = () => edit(item);
      const action = card.querySelector('.supply-delete');
      if (item.archived) {
        card.querySelector('button').remove();
        action.textContent = 'Reativar';
        action.classList.remove('supply-delete');
      }
      action.onclick = () => confirmRemoval(item, action);
      list.append(card);
    }
    status.textContent = list.children.length ? '' :
      filter.value === 'archived' && !term ? 'Nenhum item arquivado.' :
      records.length ? 'Nenhum item encontrado.' : 'Cadastre seu primeiro item de estoque.';
  }
  async function refresh() {
    const token = ++version;
    status.textContent = 'Carregando estoque…';
    try {
      const rows = await load();
      if (token !== version) return;
      records = rows;
      render();
    } catch (err) { if (token === version) status.textContent = err.message; }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled || form.inert) return;
    const owner = getUser();
    const data = { name: fields.namedItem('item').value.trim(), description: fields.description.value.trim(),
      photo, quantity: fields.quantity.valueAsNumber, revision: editing?.revision ?? 0 };
    form.inert = list.inert = true;
    try {
      if (owner) await api(editing ? 'inventory/' + editing.id : 'inventory', editing ? 'PUT' : 'POST', data);
      else {
        const rows = guestLedger.read();
        if (editing) {
          const current = rows.find(row => row.kind === 'supply' && row.id === editing.id);
          if (!current || current.revision !== data.revision) throw Error('Saldo alterado. Atualize a lista e reabra o item.');
          Object.assign(current, data, { revision: data.revision + 1 });
        } else rows.push({ ...data, id: crypto.randomUUID(), kind: 'supply' });
        guestLedger.save(rows);
      }
      if (owner !== getUser()) return;
      form.reset();
      search.value = filter.value = '';
      await refresh();
    } catch (err) {
      if (owner === getUser()) message.textContent = err.name === 'QuotaExceededError' ? 'Espaço insuficiente no navegador.' : err.message;
    } finally { form.inert = list.inert = false; }
  };
  filter.onchange = search.oninput = render;
  el('supply-refresh').onclick = refresh;

  function addUsage(item, amount) {
    const row = document.createElement('div');
    row.className = 'usage-row';
    row.dataset.id = item.id;
    row.innerHTML = '<span></span><input type="number" min="1" step="1" required><button type="button" class="filament-action filament-delete"><i class="fi fi-rr-trash" aria-hidden="true"></i></button>';
    row.querySelector('span').textContent = item.name + ' · até ' + item.limit + ' un.';
    const input = row.querySelector('input');
    input.setAttribute('aria-label', 'Quantidade usada de ' + item.name);
    input.max = item.limit;
    input.value = amount;
    const button = row.querySelector('button');
    button.setAttribute('aria-label', 'Remover ' + item.name + ' da venda');
    button.onclick = () => { row.remove(); item.option.disabled = false; picker.focus(); };
    item.option.disabled = true;
    usage.append(row);
    return input;
  }
  picker.onchange = () => {
    const item = options.find(item => item.id === picker.value);
    picker.value = '';
    if (item) addUsage(item, 1).select();
  };
  async function prepareSale(sale, previous = {}) {
    const token = ++saleVersion;
    el('sale-materials').hidden = !sale;
    ready = false;
    options = [];
    usage.replaceChildren();
    picker.replaceChildren(new Option('Adicionar item à venda', ''));
    picker.disabled = true;
    hint.textContent = '';
    if (!sale) return;
    hint.textContent = 'Carregando materiais…';
    try {
      const rows = await load(true);
      if (token !== saleVersion) return;
      options = rows.filter(item => !item.archived || previous[item.id]);
      for (const item of options) {
        const used = previous[item.id] || 0;
        item.limit = item.archived ? used : item.quantity + used;
        if (item.archived) item.name += ' (arquivado)';
        item.option = new Option(item.name + ' · ' + item.quantity + ' disponíveis', item.id);
        item.option.disabled = !item.limit;
        picker.add(item.option);
        if (used) addUsage(item, used);
      }
      picker.disabled = !options.length;
      hint.textContent = options.length ? 'Informe o total de itens usado na venda.' : 'Cadastre ou reative materiais na aba Estoque.';
      ready = true;
    } catch (err) {
      if (token === saleVersion) {
        ready = !Object.keys(previous).length;
        hint.textContent = err.message;
      }
    }
  }
  return { refresh, prepareSale, usage() {
    if (!ready) throw Error('Estoque indisponível. Aguarde ou reabra a venda.');
    return Object.fromEntries([...usage.children].map(row => [row.dataset.id, row.querySelector('input').valueAsNumber]));
  }, reset() {
    version++;
    records = [];
    form.reset();
    search.value = filter.value = status.textContent = '';
    updateHeading();
    list.replaceChildren();
    prepareSale(false);
  } };
}

