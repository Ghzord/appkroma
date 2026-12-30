'use strict';

function initProducts({ api, getUser, openDeleteDialog }) {
  const form = document.getElementById('product-form');
  const fields = form.elements;
  const preview = document.getElementById('product-preview');
  const search = document.getElementById('product-search');
  const list = document.getElementById('product-list');
  const status = document.getElementById('product-status');
  const error = form.querySelector('.error');
  const save = form.querySelector('.primary');
  const cancel = form.querySelector('[type=reset]');
  const key = 'kroma-products-v1';
  const numeric = ['height', 'width', 'depth', 'weight', 'price'];
  const optionalPrices = { shopeePrice: 'Shopee', mlPrice: 'Mercado Livre', tiktokPrice: 'TikTok Shop', b2bPrice: 'Empresa (B2B)' };
  const filter = document.getElementById('category-filter');
  const deleteCategory = document.getElementById('category-delete');
  function updateDeleteButton() {
    deleteCategory.disabled = !filter.value.startsWith('+');
    deleteCategory.title = deleteCategory.disabled ? 'Selecione uma categoria para excluir' :
      'Excluir a categoria “' + filter.value.slice(1) + '”';
  }
  const editor = document.getElementById('category-editor');
  const toggle = document.getElementById('category-toggle');
  const categoryError = editor.querySelector('.error');
  function showEditor(open) {
    editor.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Cancelar' : '+ Nova categoria';
    categoryError.textContent = '';
    if (open) editor.elements.newCategory.focus();
    else editor.reset();
  }
  toggle.onclick = () => showEditor(editor.hidden);
  const categories = new Set();
  function updateCategories(selected = fields.category.value) {
    const current = filter.value;
    fields.category.replaceChildren(new Option('Sem categoria', ''));
    filter.replaceChildren(new Option('Todas as categorias', ''), new Option('Sem categoria', '-'));
    for (const name of [...categories].sort((a, b) => a.localeCompare(b, 'pt-BR'))) {
      fields.category.add(new Option(name, name));
      filter.add(new Option(name, '+' + name));
    }
    fields.category.value = categories.has(selected) ? selected : '';
    filter.value = current;
    if (filter.selectedIndex < 0) filter.value = '';
    updateDeleteButton();
  }

  function duration(hours) {
    const total = Math.round(hours * 60);
    return [Math.floor(total / 1440), Math.floor(total / 60) % 24, total % 60];
  }
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const number = value => Number(value).toLocaleString('pt-BR');
  let records = [];
  let editing = null;
  let version = 0;
  let imageVersion = 0;
  let busy = false;

  function showPhoto(src) {
    document.getElementById('photo-action').textContent = src ? 'Trocar foto' : 'Adicionar foto';
    preview.hidden = !src;
    if (src) preview.src = src;
    else preview.removeAttribute('src');
  }

  fields.photo.onchange = async () => {
    const file = fields.photo.files[0];
    if (!file) return;
    const token = ++imageVersion;
    save.disabled = true;
    error.textContent = '';
    try {
      const result = await readPhoto(file);
      if (token === imageVersion) showPhoto(result);
    } catch {
      if (token === imageVersion) {
        fields.photo.value = '';
        error.textContent = 'Não foi possível ler a foto. Escolha uma imagem JPG, PNG ou WebP.';
      }
    } finally {
      if (token === imageVersion) save.disabled = false;
    }
  };

  form.onreset = () => {
    imageVersion++;
    editing = null;
    showPhoto('');
    error.textContent = '';
    form.querySelector('h2').textContent = 'Novo produto';
    save.textContent = 'Adicionar produto';
    cancel.hidden = true;
    save.disabled = false;
  };

  function edit({ id, data }) {
    if (busy) return;
    form.reset();
    editing = id;
    for (const field of ['product', 'code', 'notes', ...numeric]) fields[field].value = data[field];
    for (const field of Object.keys(optionalPrices)) fields[field].value = data[field] ?? '';
    fields.category.value = data.category || '';
    [fields.days.value, fields.hours.value, fields.minutes.value] = duration(data.hours);
    showPhoto(data.photo);
    form.querySelector('h2').textContent = 'Editar produto';
    save.textContent = 'Salvar alterações';
    cancel.hidden = false;
    fields.product.focus();
    form.scrollIntoView({ block: 'start' });
  }

  function render() {
    updateDeleteButton();
    list.replaceChildren();
    const term = search.value.trim().toLowerCase();
    const matches = records.filter(({ data }) =>
      (!filter.value || filter.value === (data.category ? '+' + data.category : '-')) &&
      (data.product + ' ' + data.code).toLowerCase().includes(term));
    status.textContent = matches.length ? '' : term || filter.value ? 'Nenhum produto encontrado.' : 'Nenhum produto cadastrado.';
    for (const row of matches) {
      const d = row.data;
      const card = document.createElement('article');
      card.className = 'card';
      function add(tag, text) {
        const node = document.createElement(tag);
        node.textContent = text;
        card.append(node);
        return node;
      }
      const badge = add('span', d.category || 'Sem categoria');
      badge.className = 'product-category';
      if (d.category) {
        let hue = 0;
        for (const char of d.category.toLowerCase()) hue = (hue * 31 + char.codePointAt(0)) % 360;
        badge.style.setProperty('--hue', hue);
      } else badge.classList.add('uncategorized');
      const heading = add('div', '');
      heading.className = 'product-heading';
      if (d.photo) {
        const img = document.createElement('img');
        heading.append(img);
        img.alt = d.product;
        img.src = d.photo;
      }
      const title = document.createElement('div');
      heading.append(title);
      title.append(add('p', 'Código ' + d.code), add('h2', d.product));
      const prices = add('dl', '');
      prices.className = 'catalog-prices';
      for (const [field, label] of Object.entries({ price: 'Venda direta', ...optionalPrices })) {
        if (!Number.isFinite(d[field])) continue;
        const channel = document.createElement('dt');
        channel.dataset.channel = field;
        channel.append(platformLabel(label));
        const value = document.createElement('dd');
        value.dataset.channel = field;
        value.textContent = currency.format(d[field]);
        prices.append(channel, value);
      }
      add('p', [d.height, d.width, d.depth].map(number).join(' × ') + ' cm (A × L × P)');
      const time = duration(d.hours).map((n, i) => n ? n + [' d', ' h', ' min'][i] : '').filter(Boolean).join(' ');
      add('p', number(d.weight) + ' g · ' + time + ' de impressão');
      if (d.notes) add('p', d.notes);
      const actions = add('div', '');
      actions.className = 'orders-actions';
      for (const label of ['Editar', 'Excluir']) {
        const button = document.createElement('button');
        button.className = 'button secondary';
        button.textContent = label;
        button.onclick = () => {
          if (label === 'Editar') edit(row);
          else if (!busy) openDeleteDialog({
            screen: 'catalogo',
            label: 'Excluir produto',
            description: 'O produto “' + d.product + '” (código ' + d.code + ') será removido do catálogo. Esta ação não pode ser desfeita.',
            remove: () => change(row.id),
            onDeleted: () => {
              if (editing === row.id) form.reset();
              refresh();
            }
          });
        };
        actions.append(button);
      }
      list.append(card);
    }
  }

  const local = () => JSON.parse(localStorage.getItem(key) || '[]');
  async function refresh() {
    const token = ++version;
    status.textContent = 'Carregando catálogo…';
    try {
      const rows = getUser() ? await api('products') : local();
      if (token !== version) return;
      categories.clear();
      records = rows.filter(({ data }) => {
        if (data.kind === 'category') {
          categories.add(data.name);
          return false;
        }
        if (data.category) categories.add(data.category);
        return true;
      });
      updateCategories();
      render();
    } catch (err) {
      if (token === version) status.textContent = err.message;
    }
  }

  async function change(id, data) {
    if (busy) return;
    busy = true;
    const owner = getUser();
    const feedback = data?.kind === 'category' ? categoryError : error;
    feedback.textContent = '';
    form.inert = editor.inert = toggle.disabled = true;
    try {
      if (owner) {
        await api(id ? 'products/' + id : 'products', !data ? 'DELETE' : id ? 'PUT' : 'POST', data);
      } else {
        let rows = local();
        if (!data) rows = rows.filter(row => row.id !== id);
        else if (id) rows = rows.map(row => row.id === id ? { id, data } : row);
        else rows.unshift({ id: crypto.randomUUID(), data });
        localStorage.setItem(key, JSON.stringify(rows));
      }
      if (owner !== getUser()) return;
      if (data?.kind === 'category') {
        categories.add(data.name);
        updateCategories(data.name);
        showEditor(false);
        return;
      }
      if (!data) return;
      form.reset();
      search.value = '';
      if (filter.value) filter.value = data.category ? '+' + data.category : '-';
      await refresh();
    } catch (err) {
      if (!data) throw err;
      if (owner === getUser()) feedback.textContent = err.name === 'QuotaExceededError'
        ? 'Espaço do navegador insuficiente. Tente uma foto menor.' : err.message;
    } finally {
      busy = false;
      form.inert = editor.inert = toggle.disabled = false;
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (save.disabled) return;
    const minutes = Number(fields.days.value) * 1440 + Number(fields.hours.value) * 60 + Number(fields.minutes.value);
    if (!Number.isSafeInteger(minutes) || minutes < 1) {
      error.textContent = 'Informe pelo menos um minuto de impressão.';
      fields.minutes.focus();
      return;
    }
    const data = { product: fields.product.value.trim(), code: fields.code.value.trim(),
      hours: minutes / 60, category: fields.category.value,
      notes: fields.notes.value.trim(), photo: preview.getAttribute('src') || '' };
    for (const name of numeric) data[name] = fields[name].valueAsNumber;
    for (const name of Object.keys(optionalPrices)) {
      if (fields[name].value !== '') data[name] = fields[name].valueAsNumber;
    }
    change(editing, data);
  };
  search.oninput = render;
  filter.onchange = render;
  deleteCategory.onclick = () => {
    if (busy || !filter.value.startsWith('+')) return;
    const name = filter.value.slice(1);
    openDeleteDialog({
      screen: 'catalogo',
      label: 'Excluir categoria',
      description: 'Excluir “' + name + '”? Os produtos serão mantidos e passarão para “Sem categoria”.',
      remove: async () => {
        const owner = getUser();
        const rows = owner ? await api('products') : local();
        const isCategory = row => row.data.kind === 'category' && row.data.name === name;
        const linked = row => row.data.kind !== 'category' && row.data.category === name;
        if (!owner) {
          const remaining = rows.filter(row => !isCategory(row));
          for (const row of remaining.filter(linked)) row.data.category = '';
          localStorage.setItem(key, JSON.stringify(remaining));
          return;
        }
        // Keep the category available for retry until every product is detached.
        for (const row of rows.filter(linked)) {
          if (getUser() !== owner) return;
          await api('products/' + row.id, 'PUT', { ...row.data, category: '' });
        }
        for (const row of rows.filter(isCategory)) {
          if (getUser() !== owner) return;
          await api('products/' + row.id, 'DELETE');
        }
      },
      onDeleted: () => {
        filter.value = '';
        if (fields.category.value === name) fields.category.value = '';
        refresh();
      }
    });
  };
  editor.onsubmit = event => {
    event.preventDefault();
    const name = editor.elements.newCategory.value.trim();
    const existing = [...categories].find(item => item.toLowerCase() === name.toLowerCase());
    if (existing) {
      fields.category.value = existing;
      showEditor(false);
    } else change(null, { kind: 'category', name });
  };
  return { refresh, reset() {
    showEditor(false);
    version++;
    records = [];
    categories.clear();
    filter.value = '';
    updateCategories('');
    search.value = '';
    form.reset();
    list.replaceChildren();
    status.textContent = '';
  } };
}

