'use strict';

function initQuotes({ el, api, getUser, records, render, money, savedQuantity, orderTotal, storage, openDeleteDialog, quotePrices }) {
  const dialog = el('quote-dialog'), form = el('quote-form'), fields = form.elements;
  const folderDialog = el('folder-dialog'), folderForm = el('folder-form');
  const keys = ['customer','documentId','whatsapp','email','notes','folder'];
  const localKey = 'kroma-quote-folders-v1';
  const normalize = text => String(text || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const number = item => String(item.id).replace(/-/g, '').slice(-8).toUpperCase();
  const folderName = item => String(item.values.folder || '');
  let folders = [], selected = null, draft = {}, generation = 0;
  let editingFolder = null;
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function names(all) {
    return [...new Set([...folders, ...all.map(folderName)].filter(Boolean))].sort((a,b) => a.localeCompare(b,'pt-BR'));
  }
  function choices(value) {
    const options = names(records());
    if (value && !options.includes(value)) options.push(value);
    fields.folder.replaceChildren(new Option('Sem pasta',''), ...options.map(n => new Option(n,n)));
    fields.folder.value = value || '';
  }
  function selectFolder(name) {
    selected = name;
    el('quote-search').value = el('quote-market').value = '';
    render();
  }
  const menu = node('div', '', 'folder-menu');
  menu.setAttribute('popover', 'auto');
  const rename = node('button', 'Renomear');
  const remove = node('button', 'Excluir pasta');
  menu.append(rename, remove);
  document.body.append(menu);
  function actions(folder, button) {
    const row = node('div', '', 'folder-line');
    const more = node('button', '•••', 'folder-more');
    more.type = 'button';
    more.setAttribute('aria-label', 'Opções da pasta ' + folder);
    more.setAttribute('aria-expanded', 'false');
    more.onclick = () => {
      if (more.getAttribute('aria-expanded') === 'true') return menu.hidePopover();
      const rect = more.getBoundingClientRect();
      menu.showPopover({ source: more });
      more.setAttribute('aria-expanded', 'true');
      menu.onbeforetoggle = event => {
        if (event.newState === 'closed') more.setAttribute('aria-expanded', 'false');
      };
      menu.style.left = Math.max(8, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = (rect.bottom + menu.offsetHeight + 8 < innerHeight ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4) + 'px';
      rename.onclick = () => { menu.hidePopover(); newFolder(folder); };
      remove.onclick = () => {
        menu.hidePopover();
        openDeleteDialog({
          screen: 'orcamentos', label: 'Excluir pasta',
          description: 'Excluir “' + folder + '”? Os orçamentos serão mantidos em “Sem pasta”.',
          remove: () => changeFolder(folder, ''),
          onDeleted: render
        });
      };
      rename.focus();
    };
    row.append(button, more);
    return row;
  }
  async function changeFolder(from, to) {
    const owner = getUser();
    if (owner) {
      await api('quote-folders', to ? 'PUT' : 'DELETE', { from, to });
      if (owner !== getUser()) return;
    }
    const all = records();
    for (const item of all) if (folderName(item) === from) item.values.folder = to;
    const previous = owner ? folders : JSON.parse(localStorage.getItem(localKey) || '[]');
    const next = previous.filter(name => name !== from);
    if (to) next.push(to);
    if (!owner) {
      localStorage.setItem(localKey, JSON.stringify(next));
      try { localStorage.setItem(storage, JSON.stringify(all)); }
      catch (err) { localStorage.setItem(localKey, JSON.stringify(previous)); throw err; }
    }
    generation++;
    folders = next;
    if (draft.folder === from) draft.folder = to;
    if (selected === from) selected = to;
  }
  function filter(all) {
    if (menu.matches(':popover-open')) menu.hidePopover();
    const query = normalize(el('quote-search').value);
    const channel = el('quote-market').value;
    const counts = new Map();
    for (const item of all) counts.set(folderName(item), (counts.get(folderName(item)) || 0) + 1);
    const container = el('quote-folders');
    container.replaceChildren();
    const options = names(all);
    if (selected && !options.includes(selected)) selected = null;
    for (const folder of [null, '', ...options]) {
      const label = folder === null ? 'Todos' : folder || 'Sem pasta';
      const button = node('button', '');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(folder === selected));
      button.append(node('span', label), node('b', folder === null ? all.length : counts.get(folder) || 0));
      button.onclick = () => selectFolder(folder);
      container.append(folder ? actions(folder, button) : button);
    }
    el('quote-heading').textContent = selected === null ? 'Todos os orçamentos' : selected || 'Sem pasta';
    el('quote-count').textContent = all.length;
    return all.filter(item => (selected === null || folderName(item) === selected) &&
      (!channel || quotePrices(item).some(([name]) => name === channel)) &&
      normalize([item.values.name,item.values.customer,'#' + number(item),item.values.material].join(' ')).includes(query));
  }
  async function loadFolders() {
    const token = ++generation;
    try {
      const list = getUser() ? (await api('quote-folders')).folders : JSON.parse(localStorage.getItem(localKey) || '[]');
      if (token !== generation) return;
      folders = [...new Set(list)];
      if (dialog.open) choices(fields.folder.value);
      render();
    } catch (err) {
      if (token === generation) el('quote-status').textContent = err.message;
    }
  }
  function newFolder(folder = null) {
    editingFolder = folder;
    folderForm.reset();
    el('folder-title').textContent = folder ? 'Renomear pasta' : 'Nova pasta';
    folderForm.querySelector('.primary').textContent = folder ? 'Salvar alterações' : 'Criar pasta';
    folderForm.elements.folderName.value = folder || '';
    el('folder-error').textContent = '';
    folderDialog.showModal();
    folderForm.elements.folderName.select();
  }
  el('create-folder').onclick = el('quote-new-folder').onclick = () => newFolder();
  for (const modal of [dialog, folderDialog]) {
    for (const button of modal.querySelectorAll('[data-dismiss]')) button.onclick = () => modal.close();
    modal.oncancel = event => { if (modal.querySelector('form').inert) event.preventDefault(); };
  }
  folderForm.onsubmit = async event => {
    event.preventDefault();
    if (folderForm.inert) return;
    const name = folderForm.elements.folderName.value.trim();
    const owner = getUser();
    if (name === editingFolder) return folderDialog.close();
    const existing = names(records()).filter(n => n !== editingFolder);
    if (!name || existing.some(n => normalize(n) === normalize(name)) || ['todos','sem pasta'].includes(normalize(name))) {
      el('folder-error').textContent = 'Informe um nome de pasta diferente e não vazio.';
      return;
    }
    folderForm.inert = true;
    try {
      if (editingFolder) {
        await changeFolder(editingFolder, name);
        if (owner === getUser()) { folderDialog.close(); render(); }
        return;
      }
      if (owner) await api('quote-folders','POST',{ name });
      else localStorage.setItem(localKey, JSON.stringify([...new Set([...JSON.parse(localStorage.getItem(localKey) || '[]'), name])]));
      if (owner !== getUser()) return;
      folders.push(name);
      folderDialog.close();
      if (dialog.open) choices(name);
      else selectFolder(name);
    } catch (err) { el('folder-error').textContent = err.message; }
    finally { folderForm.inert = false; }
  };
  function open(editing) {
    form.reset();
    for (const key of keys) if (key !== 'folder') fields[key].value = draft[key] || '';
    choices(draft.folder || '');
    el('quote-error').textContent = '';
    el('quote-submit').textContent = el('quote-title').textContent = editing ? 'Atualizar orçamento' : 'Salvar orçamento';
    dialog.showModal();
  }
  function read() {
    return Object.fromEntries(keys.map(key => [key, fields[key].value.trim()]));
  }
  function cover(item) {
    const header = node('div', '', 'quote-cover');
    const icon = node('i', '', 'fi fi-rr-cube');
    icon.setAttribute('aria-hidden','true');
    const quantity = savedQuantity(item);
    header.append(node('span', '#' + number(item)), icon,
      node('b', quantity + (quantity === 1 ? ' unidade' : ' unidades')));
    return header;
  }
  function printQuote(item) {
    const sheet = el('quote-print'), values = item.values, qty = savedQuantity(item);
    sheet.replaceChildren(node('strong','Kroma Creative Lab'), node('h1','Orçamento #' + number(item)),
      node('p',new Date(item.date).toLocaleDateString('pt-BR')));
    const contact = [values.customer,values.documentId,values.whatsapp,values.email].filter(Boolean);
    if (contact.length) sheet.append(node('h2','Cliente'), node('p',contact.join('\n')));
    sheet.append(node('h2',values.name || 'Produto sem nome'));
    if (values.material) sheet.append(node('p','Material: ' + values.material));
    sheet.append(node('p',qty + ' × ' + money(item.price)),node('h2','Total: ' + money(orderTotal(item.price,qty))));
    if (values.notes) sheet.append(node('h2','Observações'),node('p',values.notes));
    sheet.append(node('p','contato@kromacreativelab.com.br · (11) 92830-8998'));
    const title = document.title;
    document.title = 'Kroma - Orçamento ' + number(item);
    document.body.classList.add('printing-quote');
    window.addEventListener('afterprint', () => {
      document.title = title;
      document.body.classList.remove('printing-quote');
      sheet.replaceChildren();
    }, { once: true });
    window.print();
  }
  return { filter, open, read, cover, printQuote, loadFolders,
    start(values = {}) { draft = values; },
    newInFolder() { draft = { folder: selected || '' }; },
    saved(values) {
      draft = {};
      dialog.close();
      selected = values.folder || null;
      el('quote-search').value = el('quote-market').value = '';
    },
    reset() {
      menu.hidePopover();
      generation++;
      folders = [];
      draft = {};
      selected = null;
      folderDialog.close();
      dialog.close();
      form.reset();
      fields.folder.replaceChildren();
      el('quote-search').value = el('quote-market').value = el('quote-status').textContent = '';
      el('quote-folders').replaceChildren();
      el('quote-list').replaceChildren();
      el('quote-count').textContent = '0';
    }
  };
}
