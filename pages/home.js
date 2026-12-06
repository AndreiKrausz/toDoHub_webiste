import { el, api, formatDateTime, timeAgo } from '../lib.js';

const NEWS_SECTIONS = [
  ['ro', 'Top 5 news - Romania'],
  ['world', 'Top 5 news - World'],
  ['motorsport', 'Top 5 news - Motorsports'],
  ['it', 'Top 5 news - IT']
];

const PLACE_KEY = 'todohub.place';
const REFRESH_MS = 10 * 60 * 1000;

let timers = [];
let runId = 0;

function loadSavedPlace() {
  try {
    return JSON.parse(localStorage.getItem(PLACE_KEY));
  } catch {
    return null;
  }
}

function savePlace(place) {
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {
    /* storage not available - fine */
  }
}

function browserPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 10 * 60 * 1000 }
    );
  });
}

function weatherLine(w) {
  return [w.icon + ' ' + w.sky, 'Feels like ' + w.feelsLike + '°C', 'Wind ' + w.wind + ' km/h'];
}

function mount(container) {
  const myRun = ++runId;
  const alive = () => myRun === runId;

  const clock = el('div', { id: 'clock', text: formatDateTime() });
  const location_ = el('div', { class: 'location', text: 'Locating…' });
  const current = el('div', { class: 'muted', text: 'Loading weather…' });
  const hours = el('div', { class: 'hours' });
  const newsBoxes = {};

  const row = (title, ...children) =>
    el('section', { class: 'home-row' }, title ? el('h2', { text: title }) : null, ...children);

  container.append(
    row(null, clock),
    row(null, location_),
    row('Current weather', current),
    row('Next 12 hours', hours),
    ...NEWS_SECTIONS.map(([key, title]) => {
      newsBoxes[key] = el('ul', { class: 'news' }, el('li', { class: 'muted', text: 'Loading…' }));
      return row(title, newsBoxes[key]);
    })
  );

  // ---- clock (every second)
  timers.push(setInterval(() => { clock.textContent = formatDateTime(); }, 1000));

  // ---- weather
  let place = null;

  async function refreshWeather() {
    if (!place) return;
    try {
      const w = await api('/api/weather?lat=' + place.lat + '&lon=' + place.lon);
      if (!alive()) return;
      current.className = '';
      current.textContent = weatherLine(w.current).join('  ·  ');
      hours.replaceChildren(
        ...w.hours.map((h) =>
          el('div', { class: 'hour' },
            el('span', { text: h.time }),
            el('span', { text: h.icon + ' ' + h.sky }),
            el('span', { text: 'Feels like ' + h.feelsLike + '°C' }),
            el('span', { text: 'Wind ' + h.wind + ' km/h' })
          )
        )
      );
    } catch (err) {
      if (!alive()) return;
      current.className = 'error-text';
      current.textContent = 'Weather unavailable: ' + err.message;
      hours.replaceChildren();
      timers.push(setTimeout(refreshWeather, 2 * 60 * 1000));
    }
  }

  async function resolvePlace() {
    const saved = loadSavedPlace();
    if (saved) {
      place = saved;
      location_.textContent = '📍 ' + saved.name;
      refreshWeather();
    }
    const pos = await browserPosition();
    try {
      const p = await api('/api/place' + (pos ? '?lat=' + pos.lat + '&lon=' + pos.lon : ''));
      if (!alive()) return;
      if (p.named === false && saved && saved.name && Math.abs(saved.lat - p.lat) < 0.3 && Math.abs(saved.lon - p.lon) < 0.3) {
        p.name = saved.name; // name lookup failed this time: keep the last good name for the same area
      }
      place = p;
      savePlace(p);
      location_.textContent = '📍 ' + p.name;
      refreshWeather();
    } catch (err) {
      if (!alive()) return;
      if (!place) {
        location_.className = 'location error-text';
        location_.textContent = 'Location unavailable: ' + err.message;
      }
    }
  }

  // ---- news
  async function refreshNews(key) {
    const box = newsBoxes[key];
    try {
      const data = await api('/api/news?section=' + key);
      if (!alive()) return;
      box.replaceChildren(
        ...data.items.map((n) =>
          el('li', {},
            el('a', { href: n.link, target: '_blank', rel: 'noopener noreferrer', text: n.title }),
            el('span', { class: 'meta', text: [n.source, timeAgo(n.published)].filter(Boolean).join(' · ') })
          )
        )
      );
    } catch (err) {
      if (!alive()) return;
      box.replaceChildren(el('li', { class: 'error-text', text: 'News unavailable: ' + err.message }));
      timers.push(setTimeout(() => refreshNews(key), 2 * 60 * 1000));
    }
  }

  resolvePlace();
  NEWS_SECTIONS.forEach(([key]) => refreshNews(key));
  timers.push(setInterval(refreshWeather, REFRESH_MS));
  timers.push(setInterval(() => NEWS_SECTIONS.forEach(([key]) => refreshNews(key)), REFRESH_MS));
}

function unmount() {
  runId++;
  timers.forEach((t) => { clearInterval(t); clearTimeout(t); });
  timers = [];
}

export default { id: 'home', label: 'HOME', mount, unmount };
