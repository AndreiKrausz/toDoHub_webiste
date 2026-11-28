// Todo Hub - menu + page router.
//
// TO ADD A NEW PAGE:
//   1. Create public/pages/mypage.js that exports default { id, label, mount(container), unmount() }
//   2. Import it below and add it to the PAGES list.
// The menu button and the #mypage address are created automatically.

import { el } from './lib.js';
import { STANDALONE } from './mode.js';
import home from './pages/home.js';
import tasks from './pages/tasks.js';

// <- menu order. The first page is the default (HOME). The phone version also has a Settings page.
const PAGES = STANDALONE ? [home, tasks, (await import('./pages/settings.js')).default] : [home, tasks];

if (STANDALONE && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* app still works online */ });
}

const menu = document.getElementById('menu');
const container = document.getElementById('page');
let current = null;

function pageFromHash() {
  const id = location.hash.replace(/^#/, '');
  return PAGES.find((p) => p.id === id) || PAGES[0];
}

function show(page) {
  if (current && current.unmount) current.unmount();
  current = page;
  container.replaceChildren();
  for (const btn of menu.querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.page === page.id);
    btn.setAttribute('aria-current', btn.dataset.page === page.id ? 'page' : 'false');
  }
  document.title = 'Todo Hub - ' + page.label;
  page.mount(container);
}

for (const page of PAGES) {
  menu.append(
    el('button', {
      type: 'button',
      text: page.label,
      dataset: { page: page.id },
      onclick: () => {
        if (location.hash !== '#' + page.id) location.hash = page.id; // triggers hashchange
        else show(page);
      }
    })
  );
}

window.addEventListener('hashchange', () => show(pageFromHash()));
show(pageFromHash());
