// Small helpers shared by all pages.
import { STANDALONE } from './mode.js';

/** Create an element. Text is always inserted as text (never as HTML). */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** Call the local server. Throws Error with a readable message on failure. */
export async function api(path, { method = 'GET', body } = {}) {
  if (STANDALONE) { // phone version: answered inside the browser (see standalone.js)
    const { standaloneApi } = await import('./standalone.js');
    return standaloneApi(path, { method, body });
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-TodoHub': '1' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error('Cannot reach the Todo Hub server. Is the black window still open?');
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON reply */
  }
  if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
  return data;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

/** dd.MMM.yy HH:mm:ss  (e.g. 21.Nov.26 03:37:12) */
export function formatDateTime(d = new Date()) {
  return (
    pad(d.getDate()) + '.' + MONTHS[d.getMonth()] + '.' + pad(d.getFullYear() % 100) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
  );
}

export function timeAgo(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.round(min / 60);
  if (h < 24) return h + ' h ago';
  return Math.round(h / 24) + ' d ago';
}
