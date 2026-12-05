import { el, api } from '../lib.js';
import { STANDALONE } from '../mode.js';

// Order here = display order everywhere (change names here AND in apps-script/Code.gs + server.js).
export const CATEGORIES = ['OLI', 'AllDay', 'Home', 'Plans', 'Outside'];
export const PRIORITIES = ['UrgentNow', 'MustToday', 'Today', 'MustWeek', 'Week', 'Optional', 'KnowOf'];


const AUTO_REFRESH_MS = 90 * 1000;
const DAY_START_HOUR = 4; // a new "day" starts at 04:00 laptop time
const OUTDATED_MSG = 'Apps Script on Google is an old version: paste the new apps-script\\Code.gs and redeploy (README, section 2).';

let state;
let ui;
let timers = [];
let onVisible = null;
let mountId = 0;

// ------------------------------------------------------------ ordering / grouping

const rank = (list, value) => {
  const i = list.indexOf(value);
  return i === -1 ? list.length : i;
};

/** priority -> category -> sheet position (oldest first) */
export function sortTasks(tasks) {
  return [...tasks].sort(
    (a, b) =>
      rank(PRIORITIES, a.priority) - rank(PRIORITIES, b.priority) ||
      (rank(PRIORITIES, a.priority) === PRIORITIES.length ? a.priority.localeCompare(b.priority) : 0) ||
      rank(CATEGORIES, a.category) - rank(CATEGORIES, b.category) ||
      a.row - b.row
  );
}

export function groupTasks(tasks) {
  const groups = [];
  for (const t of sortTasks(tasks)) {
    const last = groups[groups.length - 1];
    if (last && last.priority === t.priority) last.tasks.push(t);
    else groups.push({ priority: t.priority, tasks: [t] });
  }
  return groups;
}

const keyOf = (t) => t.row + '|' + t.name;

const pad2 = (n) => String(n).padStart(2, '0');

/** Today's date as yyyy-mm-dd, where the day changes at 04:00 (so 00:00-03:59 still counts as the previous day). */
export function todayKey(now = new Date()) {
  const d = new Date(now.getTime() - DAY_START_HOUR * 3600e3);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/**
 * "Done - for the week": hidden until the next Monday at 04:00.
 * It is stored in the same "Last done" column as the date of the SUNDAY before that Monday: a task is
 * hidden while its Last done date is today or later, so it stays hidden through Sunday and is back
 * when the new day (Monday 04:00) starts. On a Sunday this equals "for today" (Monday is tomorrow).
 */
export function weekPostponeKey(now = new Date()) {
  const d = new Date(now.getTime() - DAY_START_HOUR * 3600e3);
  const daysToMonday = ((8 - d.getDay()) % 7) || 7; // Sun 1, Mon 7, Tue 6 ... Sat 2
  d.setDate(d.getDate() + daysToMonday - 1);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The day a postponed task comes back (the day after its stored date), e.g. "Mon 07.Dec". */
function returnLabel(lastDone) {
  const [y, m, d] = lastDone.split('-').map(Number);
  const back = new Date(y, m - 1, d + 1);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][back.getDay()] + ' ' + pad2(back.getDate()) + '.' + MONTHS[back.getMonth()];
}

// hidden = done today (Last done = today) or postponed (Last done in the future)
const isDoneToday = (t) => !!t.lastDone && t.lastDone >= todayKey();
const visibleTasks = () => state.tasks.filter((t) => !isDoneToday(t));
const doneTodayTasks = () => state.tasks.filter(isDoneToday);

// ------------------------------------------------------------ talking to the server

function setStatus(text, isError = false) {
  state.status = text;
  state.statusError = isError;
  if (ui && ui.status) {
    ui.status.textContent = text;
    ui.status.classList.toggle('err', isError);
  }
}

function applyTasks(tasks) {
  state.tasks = tasks;
  state.loadedOnce = true;
  state.dayKey = todayKey();
  if (state.expanded && !visibleTasks().some((t) => keyOf(t) === state.expanded)) {
    state.expanded = null;
    state.mode = 'view';
  }
  renderBoard();
}

async function loadTasks({ quiet = false } = {}) {
  if (state.busy) return;
  if (!quiet) setStatus('Loading…');
  try {
    const data = await api('/api/tasks');
    applyTasks(data.tasks);
    const now = new Date();
    setStatus('Updated ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes()));
    if (data.outdated) setStatus(OUTDATED_MSG, true);
  } catch (err) {
    setStatus(err.message, true);
  }
}

/** Run a change (add / update / delete), then show the list the sheet now holds. */
async function mutate(method, body, keepExpandedAs) {
  state.busy = true;
  setStatus('Saving…');
  renderBoard();
  try {
    const data = await api('/api/tasks', { method, body });
    state.busy = false;
    if (keepExpandedAs) state.expanded = keepExpandedAs;
    applyTasks(data.tasks);
    setStatus('Saved ✓');
    if (data.outdated) setStatus(OUTDATED_MSG, true);
    return true;
  } catch (err) {
    state.busy = false;
    setStatus(err.message, true);
    renderBoard();
    // the sheet may have changed under us: pull a fresh copy
    if (/refresh|no longer exists|changed/i.test(err.message)) {
      const msg = err.message;
      await loadTasks({ quiet: true });
      setStatus(msg, true);
    }
    return false;
  }
}

// ------------------------------------------------------------ board rendering

function selectEl(options, value, id) {
  const sel = el('select', { id }, ...options.map((o) => el('option', { value: o, text: o })));
  if (value && !options.includes(value)) sel.prepend(el('option', { value, text: value + ' (unknown)' }));
  sel.value = value || options[0];
  return sel;
}

function renderNote(task) {
  const key = keyOf(task);
  const pending = task.status === 'Pending';
  const catClass = CATEGORIES.includes(task.category) ? ' cat-' + task.category : '';
  const classes = 'note' + catClass + (pending ? ' pending' : '');

  if (state.expanded !== key) {
    return el('button', {
      class: classes,
      type: 'button',
      title: task.category + ' · ' + task.priority,
      onclick: () => {
        state.expanded = key;
        state.mode = 'view';
        renderBoard();
        const node = ui.board.querySelector('.note.open');
        if (node) node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }, el('div', { class: 'title', text: task.name }));
  }

  // ---- expanded note
  const busy = state.busy;
  const meta = [task.category || '(no category)', task.priority || '(no priority)', pending ? 'Pending' : null]
    .filter(Boolean)
    .join(' · ');
  const children = [el('div', { class: 'title', text: task.name }), el('div', { class: 'meta', text: meta })];

  if (state.mode === 'edit') {
    const cat = selectEl(CATEGORIES, task.category, 'edit-category');
    const pri = selectEl(PRIORITIES, task.priority, 'edit-priority');
    const nameInput = el('input', { id: 'edit-name', type: 'text', maxlength: '200', autocomplete: 'off' });
    nameInput.value = task.name;
    children.push(
      el('label', { for: 'edit-name', text: 'Name' }), nameInput,
      el('label', { for: 'edit-category', text: 'Category' }), cat,
      el('label', { for: 'edit-priority', text: 'Priority' }), pri,
      el('div', { class: 'note-actions' },
        el('button', {
          type: 'button', text: 'Save', disabled: busy,
          onclick: () => {
            const fields = {};
            const newName = nameInput.value.trim();
            if (newName && newName !== task.name) fields.name = newName;
            if (cat.value !== task.category) fields.category = cat.value;
            if (pri.value !== task.priority) fields.priority = pri.value;
            state.mode = 'view';
            if (!Object.keys(fields).length) return renderBoard();
            mutate('PATCH', { row: task.row, expectName: task.name, fields }, task.row + '|' + (fields.name || task.name));
          }
        }),
        el('button', { type: 'button', text: 'Cancel', onclick: () => { state.mode = 'view'; renderBoard(); } })
      )
    );
  } else if (state.mode === 'done') {
    children.push(
      el('div', { class: 'details', text: 'Done - for today, for the week, or forever?' }),
      el('div', { class: 'hint', text: 'For today: comes back tomorrow at 04:00. For the week: comes back next Monday at 04:00. Forever: deletes it from the sheet.' }),
      el('div', { class: 'note-actions' },
        el('button', {
          type: 'button', text: 'For today', disabled: busy,
          onclick: () => {
            state.expanded = null;
            state.mode = 'view';
            mutate('PATCH', { row: task.row, expectName: task.name, fields: { lastDone: todayKey(), status: 'Open' } });
          }
        }),
        el('button', {
          type: 'button', text: 'For the week', disabled: busy,
          onclick: () => {
            state.expanded = null;
            state.mode = 'view';
            mutate('PATCH', { row: task.row, expectName: task.name, fields: { lastDone: weekPostponeKey(), status: 'Open' } });
          }
        }),
        el('button', {
          type: 'button', text: 'Forever', class: 'danger', disabled: busy,
          onclick: () => {
            state.expanded = null;
            state.mode = 'view';
            mutate('DELETE', { row: task.row, expectName: task.name });
          }
        }),
        el('button', { type: 'button', text: 'Cancel', onclick: () => { state.mode = 'view'; renderBoard(); } })
      )
    );
  } else if (state.mode === 'details') {
    const area = el('textarea', { id: 'edit-details', maxlength: '5000' });
    area.value = task.details || '';
    children.push(
      el('label', { for: 'edit-details', text: 'Details' }), area,
      el('div', { class: 'note-actions' },
        el('button', {
          type: 'button', text: 'Save', disabled: busy,
          onclick: () => {
            state.mode = 'view';
            if (area.value.trim() === (task.details || '').trim()) return renderBoard();
            mutate('PATCH', { row: task.row, expectName: task.name, fields: { details: area.value } }, key);
          }
        }),
        el('button', { type: 'button', text: 'Cancel', onclick: () => { state.mode = 'view'; renderBoard(); } })
      )
    );
    queueMicrotask(() => area.focus());
  } else {
    children.push(
      el('div', { class: 'details' + (task.details ? '' : ' empty'), text: task.details || 'No details.' }),
      el('div', { class: 'note-actions' },
        el('button', {
          type: 'button', class: 'danger', text: 'Done', disabled: busy,
          onclick: () => { state.mode = 'done'; renderBoard(); } // every task asks: for today or forever
        }),
        el('button', {
          type: 'button', disabled: busy, text: pending ? 'Reopen' : 'Pending',
          onclick: () => mutate('PATCH', { row: task.row, expectName: task.name, fields: { status: pending ? 'Open' : 'Pending' } }, key)
        }),
        el('button', { type: 'button', text: 'Edit', disabled: busy, onclick: () => { state.mode = 'edit'; renderBoard(); } }),
        el('button', { type: 'button', text: 'Details', disabled: busy, onclick: () => { state.mode = 'details'; renderBoard(); } }),
        el('button', { type: 'button', text: 'Close', onclick: () => { state.expanded = null; state.mode = 'view'; renderBoard(); } })
      )
    );
  }

  return el('article', { class: classes + ' open' }, ...children);
}

function renderBoard() {
  if (!ui || !ui.board) return;
  ui.addBtn.disabled = state.busy;
  ui.refreshBtn.disabled = state.busy;
  const board = ui.board;
  board.replaceChildren();

  if (!state.loadedOnce && !state.tasks.length) return;

  if (!state.tasks.length) {
    board.append(el('div', { class: 'empty-board', text: 'No tasks yet. Use "+ Add task" to create the first one.' }));
    return;
  }
  const visible = visibleTasks();
  if (!visible.length) {
    board.append(el('div', { class: 'empty-board', text: 'Nothing left for today. 🎉' }));
  }
  for (const g of groupTasks(visible)) {
    board.append(
      el('section', { class: 'group' },
        el('h3', { text: (g.priority || '(no priority)') + ' · ' + g.tasks.length }),
        el('div', { class: 'notes' }, g.tasks.map(renderNote))
      )
    );
  }
  const done = doneTodayTasks();
  if (done.length) board.append(renderDoneToday(done)); // very bottom of the page
}

function renderDoneToday(list) {
  const items = sortTasks(list).map((t) =>
    el('li', { class: 'done-item' + (CATEGORIES.includes(t.category) ? ' cat-' + t.category : '') },
      el('span', { class: 'done-name', text: t.name }),
      el('span', { class: 'done-meta', text: [t.category, t.priority].filter(Boolean).join(' · ') + (t.lastDone > todayKey() ? ' · back ' + returnLabel(t.lastDone) + ' 04:00' : '') }),
      el('button', {
        type: 'button', class: 'btn small', text: 'Reopen', disabled: state.busy,
        onclick: () => mutate('PATCH', { row: t.row, expectName: t.name, fields: { lastDone: '' } })
      })
    )
  );
  const box = el('details', { class: 'done-today' },
    el('summary', { text: (list.some((t) => t.lastDone > todayKey()) ? 'Done / postponed (' : 'Done today (') + list.length + ')' }),
    el('ul', {}, items)
  );
  if (state.doneOpen) box.open = true;
  box.addEventListener('toggle', () => { state.doneOpen = box.open; });
  return box;
}

// ------------------------------------------------------------ add dialog

function buildDialog() {
  const name = el('input', { id: 'add-name', type: 'text', maxlength: '200', required: true, autocomplete: 'off' });
  const cat = el('select', { id: 'add-category', required: true },
    el('option', { value: '', text: 'Select…', disabled: true, selected: true, hidden: true }),
    ...CATEGORIES.map((c) => el('option', { value: c, text: c })));
  const pri = el('select', { id: 'add-priority', required: true },
    el('option', { value: '', text: 'Select…', disabled: true, selected: true, hidden: true }),
    ...PRIORITIES.map((p) => el('option', { value: p, text: p })));
  const details = el('textarea', { id: 'add-details', maxlength: '5000' });
  const error = el('div', { class: 'form-error', role: 'alert' });
  const save = el('button', { type: 'submit', class: 'btn primary', text: 'Add task' });
  const cancel = el('button', { type: 'button', class: 'btn', text: 'Cancel' });

  const form = el('form', { method: 'dialog' },
    el('label', { for: 'add-name' }, 'Task name', name),
    el('label', { for: 'add-category' }, 'Category', cat),
    el('label', { for: 'add-priority' }, 'Priority', pri),
    el('label', { for: 'add-details' }, 'Details (optional)', details),
    error,
    el('div', { class: 'row' }, cancel, save)
  );
  const dialog = el('dialog', { 'aria-label': 'Add task' }, el('h2', { text: 'New task' }), form);

  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!name.value.trim()) { error.textContent = 'Please enter a task name.'; name.focus(); return; }
    save.disabled = true;
    error.textContent = '';
    const ok = await mutate('POST', { name: name.value, category: cat.value, priority: pri.value, details: details.value });
    save.disabled = false;
    if (ok) {
      dialog.close();
    } else {
      error.textContent = state.status;
    }
  });
  dialog.addEventListener('close', () => {
    form.reset();
    error.textContent = '';
  });

  return {
    dialog,
    open() {
      form.reset();
      error.textContent = '';
      dialog.showModal();
      name.focus();
    }
  };
}

// ------------------------------------------------------------ page

function setupBox() {
  if (STANDALONE) {
    return el('div', { class: 'setup-box' },
      el('h2', { text: 'One-time setup needed' }),
      el('p', {}, 'The Tasks page stores its data in your Google Sheet. Enter the connection details once on this phone.'),
      el('button', { class: 'btn primary', type: 'button', text: 'Open Settings', onclick: () => { location.hash = 'settings'; } })
    );
  }
  return el('div', { class: 'setup-box' },
    el('h2', { text: 'One-time setup needed' }),
    el('p', {}, 'The Tasks page stores its data in your Google Sheet, but the connection is not set up yet.'),
    el('ol', {},
      el('li', {}, 'Open README.txt in the Todo Hub folder, section "Connect the Google Sheet".'),
      el('li', {}, 'Paste the Web app URL into config.json (field appsScriptUrl).'),
      el('li', {}, 'Close the black server window and run start.bat again.')
    )
  );
}

async function mount(container) {
  state = { tasks: [], expanded: null, mode: 'view', busy: false, status: '', statusError: false, loadedOnce: false, doneOpen: false, dayKey: todayKey() };

  const addBtn = el('button', { class: 'btn primary', type: 'button', text: '+ Add task' });
  const refreshBtn = el('button', { class: 'btn', type: 'button', text: 'Refresh', onclick: () => loadTasks() });
  const status = el('span', { class: 'status', 'aria-live': 'polite' });
  const board = el('div', { id: 'board' });
  const add = buildDialog();
  addBtn.addEventListener('click', () => add.open());

  ui = { addBtn, refreshBtn, status, board };
  container.append(el('div', { class: 'toolbar' }, addBtn, refreshBtn, el('span', { class: 'spacer' }), status), board, add.dialog);

  const myMount = ++mountId;
  let configured = true;
  try {
    configured = (await api('/api/status')).configured;
  } catch (err) {
    if (myMount === mountId) setStatus(err.message, true);
    return;
  }
  if (myMount !== mountId) return;
  if (!configured) {
    addBtn.disabled = true;
    refreshBtn.disabled = true;
    board.replaceChildren(setupBox());
    return;
  }

  await loadTasks();
  if (myMount !== mountId) return;

  timers.push(
    setInterval(() => {
      const editing = state.mode !== 'view' || add.dialog.open;
      if (!state.busy && !editing && document.visibilityState === 'visible') loadTasks({ quiet: true });
    }, AUTO_REFRESH_MS)
  );
  // at 04:00 the "day" changes: tasks marked done yesterday must show again
  timers.push(setInterval(() => { if (state.dayKey !== todayKey()) { state.dayKey = todayKey(); renderBoard(); } }, 30 * 1000));
  onVisible = () => {
    if (state.dayKey !== todayKey()) { state.dayKey = todayKey(); renderBoard(); }
    const editing = state.mode !== 'view' || add.dialog.open;
    if (document.visibilityState === 'visible' && !state.busy && !editing) loadTasks({ quiet: true });
  };
  document.addEventListener('visibilitychange', onVisible);
}

function unmount() {
  mountId++;
  timers.forEach((t) => { clearInterval(t); clearTimeout(t); });
  timers = [];
  if (onVisible) document.removeEventListener('visibilitychange', onVisible);
  onVisible = null;
  ui = null;
}

export default { id: 'tasks', label: 'Tasks', mount, unmount };
