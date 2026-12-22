'use strict';

function initCostProfile({ el, calculate, money, key, api, getUser }) {
  const panel = el('cost-settings'), form = el('cost-profile'), status = el('settings-status');
  const city = el('cost-city'), results = el('city-results'), provider = el('energy-provider');
  const rate = el('energy-rate'), model = el('printer-model'), watts = el('printer-watts');
  const rows = el('material-rows'), used = el('material-used'), price = el('filament');
  const preferred = el('default-material');
  let saved = {}, active = {}, generation = 0, notice = '';
  const printers = { 'Bambu Lab A1': 95, 'Bambu Lab A1 mini': 60, 'Bambu Lab P1S': 110,
    'Bambu Lab P1P': 105, 'Bambu Lab X1 Carbon': 115, 'Creality Ender 3': 120,
    'Creality Ender 3 V3 SE': 110, 'Creality K1': 130, 'Prusa MK4': 105, 'Prusa MINI+': 65 };
  for (const name of Object.keys(printers)) model.add(new Option(name, name));
  const clean = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const towns = brazilianCities.map(name => ({ name, search: clean(name), city: clean(name.slice(0, -5)) }));
  let selectedCity = '', cursor = -1;
  function closeCities() {
    results.hidden = true;
    city.setAttribute('aria-expanded', 'false');
    city.removeAttribute('aria-activedescendant');
    cursor = -1;
  }
  function updateSummary() {
    const cost = Number(watts.value) * Number(rate.value) / 1000;
    el('energy-hour').textContent = cost.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 });
    el('settings-summary').textContent = [saved.printer || (saved['printer-watts'] && saved['printer-watts'] + ' W'),
      saved.material || '', saved.machine && money(Number(saved.machine)) + '/h'].filter(Boolean).join(' · ') || 'Impressora, energia e materiais';
  }
  function changed() {
    status.textContent = 'Salve para aplicar as alterações.';
    updateSummary();
  }
  function suggestRate() {
    const rates = energyRates[selectedCity.slice(-2)];
    if (!rates) return;
    const values = Object.values(rates);
    rate.value = provider.value ? rates[provider.value] : Number((values.reduce((a,b) => a+b, 0) / values.length).toFixed(5));
    changed();
  }
  function setCity(value, agency = '') {
    selectedCity = city.value = value;
    closeCities();
    const uf = value.slice(-2), rates = energyRates[uf];
    provider.replaceChildren(new Option(rates ? 'Média de ' + uf : 'Selecione a cidade', ''));
    provider.disabled = !rates;
    el('city-info').textContent = rates ? 'Estimativa regional de ' + uf + '. Confira sua distribuidora.' : 'Selecione a cidade para estimar a tarifa.';
    if (rates) {
      for (const name of Object.keys(rates)) provider.add(new Option(name, name));
      if (Object.hasOwn(rates, agency)) provider.value = agency;
    }
  }
  function chooseCity(name) {
    setCity(name);
    suggestRate();
  }
  city.oninput = () => {
    const text = city.value, term = clean(text);
    if (selectedCity) {
      setCity('');
      city.value = text;
      rate.value = '';
      changed();
    }
    closeCities();
    results.replaceChildren();
    if (term.length < 2) return;
    const matches = towns.filter(t => t.search.startsWith(term));
    const exact = matches.find(t => t.search === term);
    if (exact) return chooseCity(exact.name);
    for (const town of matches.slice(0, 12)) {
      const option = document.createElement('button');
      option.type = 'button';
      option.tabIndex = -1;
      option.setAttribute('role', 'option');
      option.id = 'town-' + results.children.length;
      option.textContent = town.name;
      option.onmousedown = event => event.preventDefault();
      option.onclick = () => chooseCity(town.name);
      results.append(option);
    }
    results.hidden = !matches.length;
    city.setAttribute('aria-expanded', String(!results.hidden));
    el('city-info').textContent = matches.length ? 'Escolha a cidade e a UF.' : 'Cidade não encontrada. Informe a tarifa manualmente.';
  };
  city.onkeydown = event => {
    if (results.hidden) return;
    if (event.key === 'Escape') return closeCities();
    if (!['ArrowUp','ArrowDown','Enter'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Enter') return results.children[Math.max(cursor, 0)].click();
    cursor = Math.max(0, Math.min(results.children.length - 1, cursor + (event.key === 'ArrowUp' ? -1 : 1)));
    for (const option of results.children) option.setAttribute('aria-selected', String(option === results.children[cursor]));
    city.setAttribute('aria-activedescendant', results.children[cursor].id);
    results.children[cursor].scrollIntoView({block:'nearest'});
  };
  city.onblur = () => {
    const query = clean(city.value);
    const exact = towns.filter(t => t.city === query);
    if (!results.hidden && exact.length === 1) chooseCity(exact[0].name);
    closeCities();
  };
  provider.onchange = suggestRate;
  model.onchange = () => {
    watts.value = printers[model.value] ?? '';
    changed();
  };
  for (const input of [rate, watts, el('machine')]) input.addEventListener('input', changed);
  function materials() {
    return [...rows.children].map(row => ({ name: row.children[0].value.trim(), price: row.children[1].value }));
  }
  function fillOptions(select, items, selected) {
    select.replaceChildren(new Option('Preço manual', ''));
    for (const m of items) select.add(new Option(m.name + ' · ' + money(Number(m.price)) + '/kg', m.name));
    select.value = items.some(m => m.name === selected) ? selected : '';
  }
  function syncMaterials(selected = preferred.value) {
    const items = materials().filter(m => m.name && Number(m.price) > 0);
    fillOptions(preferred, items, selected);
  }
  function addMaterial(item = {}) {
    const row = document.createElement('div');
    row.className = 'material-row';
    row.innerHTML = '<input aria-label="Nome do material" placeholder="PLA, PETG…" maxlength="60"><input aria-label="Preço por quilo" type="number" min="0.01" step="any" placeholder="R$/kg"><button type="button" class="filament-action filament-delete" aria-label="Remover material"><i class="fi fi-rr-trash" aria-hidden="true"></i></button>';
    const [name, value, remove] = row.children;
    name.value = item.name || '';
    value.value = item.price || '';
    let prior = name.value;
    row.oninput = () => {
      const select = !preferred.value || preferred.value === prior;
      prior = name.value.trim();
      syncMaterials(select ? prior : preferred.value);
      changed();
    };
    remove.onclick = () => {
      row.remove();
      if (!rows.children.length) addMaterial();
      syncMaterials();
      changed();
    };
    rows.append(row);
    return name;
  }
  el('material-add').onclick = () => addMaterial().focus();
  preferred.onchange = changed;
  used.onchange = () => {
    const material = saved.materials?.find(m => m.name === used.value);
    if (material) price.value = material.price;
    calculate();
  };
  price.addEventListener('input', () => { used.value = ''; });
  function snapshot() {
    const { city = '', provider = '', printer = '', machine = '', 'printer-watts': power = '', 'energy-rate': tariff = '' } = active;
    return { city, provider, printer, machine, 'printer-watts': power, 'energy-rate': tariff, material: used.value };
  }
  function restore(history) {
    active = history || saved;
    fillOptions(used, saved.materials || [], active.material);
    if (history && history.material) {
      if (!used.value) used.add(new Option(history.material, history.material));
      used.value = history.material;
      used.selectedOptions[0].textContent = history.material + ' · ' + money(Number(price.value)) + '/kg';
    }
    if (!history) price.value = saved.materials?.find(m => m.name === used.value)?.price || saved.filament || '';
  }
  function showSaved() {
    setCity(saved.city || '', saved.provider);
    model.value = Object.hasOwn(printers, saved.printer) ? saved.printer : '';
    watts.value = saved['printer-watts'] ?? '';
    rate.value = saved['energy-rate'] ?? '';
    el('machine').value = saved.machine ?? '';
    rows.replaceChildren();
    for (const item of saved.materials || []) addMaterial(item);
    if (!rows.children.length) addMaterial();
    syncMaterials(saved.material || '');
    updateSummary();
    el('settings-check').hidden = ![saved.printer, saved.city, saved.machine, saved['printer-watts'], saved['energy-rate'], saved.materials?.length].some(Boolean);
    status.textContent = notice || (getUser() ? 'Configuração da sua conta.' : 'As preferências ficam neste navegador.');
  }
  function cache(data) {
    try { localStorage.setItem(key(), JSON.stringify(data)); return true; } catch { return false; }
  }
  async function load() {
    const token = ++generation;
    const owner = getUser();
    panel.open = false;
    notice = '';
    saved = {};
    try {
      const local = JSON.parse(localStorage.getItem(key()) || 'null');
      if (Array.isArray(local?.materials)) saved = local;
    } catch {}
    showSaved();
    restore();
    form.inert = Boolean(owner);
    if (!owner) return;
    const initial = saved;
    const initialPrice = price.value;
    try {
      const { profile } = await api('cost-profile');
      if (generation !== token) return;
      if (profile) {
        saved = profile;
        cache(saved);
        showSaved();
        if (active === initial && price.value === initialPrice) restore();
        calculate();
      } else if (saved.materials) {
        status.textContent = 'Salve para copiar a configuração deste navegador para a conta.';
      }
    } catch (err) {
      if (generation === token) status.textContent = notice = err.message;
    } finally {
      if (generation === token) form.inert = false;
    }
  }
  panel.addEventListener('toggle', () => { if (!panel.open) showSaved(); });
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.inert) return;
    const items = materials().filter(m => m.name || m.price);
    if (items.some(m => !m.name || !(Number(m.price) > 0))) {
      status.textContent = 'Informe o nome e o preço por kg de cada material.';
      return;
    }
    if (new Set(items.map(m => m.name.toLowerCase())).size !== items.length) {
      status.textContent = 'Use nomes diferentes para os materiais.';
      return;
    }
    if (city.value.trim() && !selectedCity) {
      status.textContent = 'Selecione uma cidade da lista ou deixe o campo vazio.';
      city.focus();
      return;
    }
    const data = { city: selectedCity, provider: provider.value, printer: model.value, material: preferred.value,
      materials: items, machine: el('machine').value, filament: items.find(m => m.name === preferred.value)?.price || '',
      'printer-watts': watts.value, 'energy-rate': rate.value };
    const token = generation;
    const owner = getUser();
    form.inert = true;
    try {
      if (owner) await api('cost-profile', 'PUT', data);
      if (generation !== token) return;
      if (!cache(data) && !owner) throw Error('Não foi possível salvar neste navegador.');
      saved = data;
      notice = owner ? 'Configuração salva na conta.' : 'Configuração salva neste navegador.';
      showSaved();
      const manual = price.value;
      restore();
      if (!data.material) price.value = manual;
      panel.open = false;
      calculate();
    } catch (err) {
      if (generation === token) status.textContent = err.message;
    } finally {
      if (generation === token) form.inert = false;
    }
  };
  el('settings-close').onclick = () => { panel.open = false; };
  return { restore, snapshot, load };
}
