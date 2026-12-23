'use strict';

(() => {
  const menu = document.createElement('div');
  menu.id = 'kroma-options';
  menu.className = 'kroma-menu';
  menu.setAttribute('role', 'listbox');
  if (menu.showPopover) menu.popover = 'manual';
  let field = null;
  let active = null;
  let prefix = '';
  let timer;
  const observer = new MutationObserver(close);
  const isSelect = node => node instanceof HTMLSelectElement && !node.multiple && node.size <= 1 && !node.disabled;

  function close() {
    if (!field) return;
    observer.disconnect();
    field.removeAttribute('aria-controls');
    field.removeAttribute('aria-activedescendant');
    field.removeAttribute('aria-expanded');
    menu.remove();
    field = active = null;
    prefix = '';
  }

  function highlight(item, scroll = true) {
    if (!item || item.getAttribute('aria-disabled') === 'true') return;
    active?.classList.remove('active');
    active = item;
    item.classList.add('active');
    field.setAttribute('aria-activedescendant', item.id);
    if (scroll) item.scrollIntoView({ block: 'nearest' });
  }

  function choose(item) {
    if (!field || !item || item.getAttribute('aria-disabled') === 'true') return;
    const select = field;
    const index = Number(item.dataset.index);
    close();
    select.focus({ preventScroll: true });
    if (index === select.selectedIndex) return;
    select.selectedIndex = index;
    for (const type of ['input', 'change']) select.dispatchEvent(new Event(type, { bubbles: true }));
  }

  function open(select) {
    close();
    field = select;
    observer.observe(select, { childList: true, subtree: true });
    select.focus({ preventScroll: true });
    menu.replaceChildren();
    menu.setAttribute('aria-label', select.getAttribute('aria-label') || 'Opções');
    for (const option of select.options) {
      if (option.hidden) continue;
      const item = document.createElement('div');
      item.id = 'kroma-option-' + option.index;
      item.dataset.index = option.index;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.setAttribute('aria-disabled', String(option.disabled));
      if (['history-market', 'quote-market', 'quote-pdf-channel'].includes(select.id)) {
        item.append(platformLabel(option.label));
      } else item.textContent = option.label;
      menu.append(item);
    }
    select.setAttribute('aria-expanded', 'true');
    select.setAttribute('aria-controls', menu.id);
    (select.closest('dialog') || document.body).append(menu);
    menu.showPopover?.();
    const rect = select.getBoundingClientRect();
    const width = Math.min(innerWidth - 24, Math.max(180, rect.width));
    menu.style.width = width + 'px';
    menu.style.left = Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + 'px';
    const below = innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    const up = below < Math.min(320, menu.scrollHeight + 2) && above > below;
    menu.style.maxHeight = Math.max(45, Math.min(320, up ? above : below)) + 'px';
    menu.style.top = (up ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6) + 'px';
    highlight(menu.querySelector('[aria-selected=true][aria-disabled=false]') || menu.querySelector('[aria-disabled=false]'));
  }

  document.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target) && event.target !== field) close();
  }, true);
  document.addEventListener('mousedown', event => {
    if (menu.contains(event.target) || (event.button === 0 && isSelect(event.target))) event.preventDefault();
  }, true);
  document.addEventListener('click', event => {
    if (!isSelect(event.target)) return;
    event.preventDefault();
    if (event.target === field) close();
    else open(event.target);
  }, true);
  menu.onpointermove = event => highlight(event.target.closest('[role=option]'), false);
  menu.onclick = event => choose(event.target.closest('[role=option]'));
  document.addEventListener('keydown', event => {
    if (!isSelect(event.target)) return;
    const { key } = event;
    if (key === 'Tab') return close();
    if (key === 'Escape' && !field) return;
    const typing = key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (!typing && !['Enter','Escape','ArrowUp','ArrowDown','Home','End','F4'].includes(key)) return;
    event.preventDefault();
    if (key === 'Escape') return close();
    if (field !== event.target) {
      open(event.target);
      if (!typing || key === ' ') return;
    }
    if (key === 'Enter' || key === ' ') return choose(active);
    if (key === 'F4') return close();
    const items = [...menu.querySelectorAll('[aria-disabled=false]')];
    const index = items.indexOf(active);
    if (typing) {
      prefix += key.toLowerCase();
      clearTimeout(timer);
      timer = setTimeout(() => { prefix = ''; }, 650);
      highlight(items.find(item => item.textContent.toLowerCase().startsWith(prefix)));
    } else if (key === 'Home') highlight(items[0]);
    else if (key === 'End') highlight(items.at(-1));
    else highlight(items[index + (key === 'ArrowUp' ? -1 : 1)]);
  }, true);
  document.addEventListener('focusin', event => { if (event.target !== field) close(); });
  document.addEventListener('scroll', event => { if (event.target !== menu) close(); }, true);
  window.addEventListener('resize', close);
  window.addEventListener('hashchange', close);
  document.documentElement.classList.add('custom-menus');
})();
