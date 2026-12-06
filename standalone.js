// Todo Hub - PHONE MODE.
// Replaces the laptop server: the same /api/... calls are answered here, inside the browser.
//   tasks   -> your Google Apps Script (which reads/writes your Google Sheet)
//   news    -> your Google Apps Script (it downloads the feeds; a browser may not)
//   weather -> Open-Meteo,  place -> BigDataCloud / ipwho.is   (straight from the phone)
// The Script URL and token are typed once in Settings and stay in this browser only.

const CFG_KEY = 'todohub.cfg';
const REQUIRED_SCRIPT_VERSION = 6; // Code.gs version this app expects
const CATEGORIES = ['OLI', 'AllDay', 'Home', 'Plans', 'Outside'];
const PRIORITIES = ['UrgentNow', 'MustToday', 'MustWeek', 'ShouldDo', 'KnowOf'];
const STATUSES = ['Open', 'Pending'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /^(https:\/\/script\.google\.com\/(a\/macros\/[^\/]+\/|macros\/)s\/[A-Za-z0-9_-]+\/exec|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/exec)$/;

// ---------------------------------------------------------------- settings (kept in this browser only)

export function loadConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(CFG_KEY));
    if (c && typeof c.url === 'string' && c.url && typeof c.token === 'string' && c.token) return c;
  } catch { /* nothing saved */ }
  return null;
}

export function saveConfig(url, token) {
  url = String(url || '').trim();
  token = String(token || '').trim();
  if (!URL_RE.test(url)) throw new Error('The Script URL must look like https://script.google.com/macros/s/.../exec (the "Web app" URL of your deployment).');
  if (token.length < 16) throw new Error('The token looks too short. Paste the whole TOKEN from Code.gs.');
  localStorage.setItem(CFG_KEY, JSON.stringify({ url, token }));
  bridgeVersion = null;
}

export function clearConfig() {
  localStorage.removeItem(CFG_KEY);
  bridgeVersion = null;
}

/** Forget how this phone talks to Google, so the next request probes it again. */
export function resetTransport() {
  const c = loadConfig();
  if (c) localStorage.setItem(CFG_KEY, JSON.stringify({ url: c.url, token: c.token }));
}

// ---------------------------------------------------------------- helpers

class ApiError extends Error {}

async function fetchT(url, opts = {}, timeoutMs = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function fetchJson(url, timeoutMs) {
  const res = await fetchT(url, {}, timeoutMs || 9000);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

const cache = new Map();
async function cached(key, ttlMs, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.data;
  try {
    const data = await loader();
    cache.set(key, { t: Date.now(), data });
    return data;
  } catch (err) {
    if (hit) return { ...hit.data, stale: true };
    throw err;
  }
}

function num(value, min, max, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new ApiError('Invalid ' + label);
  return n;
}

function str(value, max, label, { required = false } = {}) {
  const s = String(value == null ? '' : value).replace(/\r\n/g, '\n').trim();
  if (required && !s) throw new ApiError(label + ' is required');
  if (s.length > max) throw new ApiError(label + ' is too long');
  return s;
}

function oneOf(value, list, label) {
  if (!list.includes(value)) throw new ApiError('Invalid ' + label);
  return value;
}

// ---------------------------------------------------------------- talking to Google Apps Script

let bridgeVersion = null;
let queue = Promise.resolve();
const enqueue = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; };

const NO_REPLY = 'Cannot reach Google (no internet, or the Script URL in Settings is wrong).';

async function readReply(res) {
  let data;
  try {
    data = JSON.parse(await res.text());
  } catch {
    throw new ApiError('Unexpected reply from Google Apps Script. In Settings check the Script URL, and that the deployment is set to "Anyone".');
  }
  if (!data.ok) {
    if (data.error === 'Unauthorized') throw new ApiError('Google refused the token. Check the token in Settings.');
    throw new ApiError(data.error || 'Sheet error');
  }
  if (data.version !== undefined) bridgeVersion = Number(data.version) || 0;
  return data;
}

async function viaPost(cfg, payload) {
  // text/plain keeps this a "simple" request: no pre-flight, which Apps Script cannot answer.
  const res = await fetchT(cfg.url, { method: 'POST', body: JSON.stringify({ ...payload, token: cfg.token }), redirect: 'follow', credentials: 'omit', cache: 'no-store' }, 30000);
  return readReply(res);
}

async function viaGet(cfg, payload) {
  const text = JSON.stringify({ ...payload, token: cfg.token });
  if (encodeURIComponent(text).length > 7500) throw new ApiError('This text is too long to save in this phone’s compatibility mode (shorten the details).');
  const res = await fetchT(cfg.url + '?p=' + encodeURIComponent(text), { redirect: 'follow', credentials: 'omit', cache: 'no-store' }, 30000);
  return readReply(res);
}

/** First request on a phone: find out whether POST replies are readable; if not, use GET. */
async function ensureTransport(cfg) {
  if (cfg.transport === 'post' || cfg.transport === 'get') return cfg.transport;
  let transport = 'post';
  try {
    await viaPost(cfg, { action: 'list' });
  } catch (err) {
    if (err instanceof ApiError) throw err; // Google answered: URL/token problem, not a transport problem
    try {
      await viaGet(cfg, { action: 'list' });
      transport = 'get';
    } catch (err2) {
      if (err2 instanceof ApiError) throw err2;
      throw new ApiError(NO_REPLY);
    }
  }
  cfg.transport = transport;
  try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* fine */ }
  return transport;
}

function bridge(payload) {
  return enqueue(async () => {
    const cfg = loadConfig();
    if (!cfg) throw new ApiError('Not set up yet. Open Settings and enter the Script URL and token.');
    const transport = await ensureTransport(cfg);
    try {
      return await (transport === 'get' ? viaGet : viaPost)(cfg, payload);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(err && err.name === 'AbortError' ? 'Google took too long to answer. Try again.' : NO_REPLY);
    }
  });
}

function withVersionCheck(data) {
  return { tasks: data.tasks || [], outdated: bridgeVersion !== null && bridgeVersion < REQUIRED_SCRIPT_VERSION, scriptVersion: bridgeVersion };
}

const OLD_SCRIPT = 'The Apps Script on Google is an old version, so nothing was changed. Paste the new Code.gs and redeploy a new version (README-PHONE, step 2).';

async function handleTasks(method, body) {
  if (method === 'GET') return withVersionCheck(await bridge({ action: 'list' }));

  // writes only through an up-to-date script (the sheet layout is tied to the script version)
  if (bridgeVersion === null) await bridge({ action: 'list' });
  if (bridgeVersion < REQUIRED_SCRIPT_VERSION) throw new ApiError(OLD_SCRIPT);

  if (method === 'POST') {
    const task = {
      name: str(body.name, 200, 'Name', { required: true }),
      category: oneOf(body.category, CATEGORIES, 'category'),
      priority: oneOf(body.priority, PRIORITIES, 'priority'),
      details: str(body.details, 5000, 'Details')
    };
    return withVersionCheck(await bridge({ action: 'add', ...task }));
  }

  if (method === 'PATCH') {
    const fields = {};
    const f = body.fields || {};
    if (f.name !== undefined) fields.name = str(f.name, 200, 'Name', { required: true });
    if (f.category !== undefined) fields.category = oneOf(f.category, CATEGORIES, 'category');
    if (f.priority !== undefined) fields.priority = oneOf(f.priority, PRIORITIES, 'priority');
    if (f.status !== undefined) fields.status = oneOf(f.status, STATUSES, 'status');
    if (f.details !== undefined) fields.details = str(f.details, 5000, 'Details');
    if (f.lastDone !== undefined) {
      const d = str(f.lastDone, 10, 'Last done');
      if (d && !DATE_RE.test(d)) throw new ApiError('Invalid date');
      fields.lastDone = d;
    }
    if (!Object.keys(fields).length) throw new ApiError('Nothing to update');
    const row = Number(body.row);
    if (!Number.isInteger(row) || row < 2) throw new ApiError('Invalid row');
    const data = await bridge({ action: 'update', row, expectName: str(body.expectName, 200, 'Name', { required: true }), fields });
    if (fields.name) {
      const saved = (data.tasks || []).find((t) => t.row === row);
      if (!saved || saved.name !== fields.name) throw new ApiError('The new name was NOT saved. Update the Apps Script (README-PHONE, step 2).');
    }
    return withVersionCheck(data);
  }

  if (method === 'DELETE') {
    const row = Number(body.row);
    if (!Number.isInteger(row) || row < 2) throw new ApiError('Invalid row');
    return withVersionCheck(await bridge({ action: 'delete', row, expectName: str(body.expectName, 200, 'Name', { required: true }) }));
  }

  throw new ApiError('Method not allowed');
}

// ---------------------------------------------------------------- location

async function handlePlace(q) {
  if (q.has('lat') && q.has('lon')) {
    const lat = num(q.get('lat'), -90, 90, 'lat');
    const lon = num(q.get('lon'), -180, 180, 'lon');
    let name = lat.toFixed(3) + ', ' + lon.toFixed(3);
    const key = lat.toFixed(2) + ',' + lon.toFixed(2);
    let found = '';
    try {
      const d = await cached('rev:' + key, 24 * 3600e3, () =>
        fetchJson('https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=en&latitude=' + lat + '&longitude=' + lon));
      const place = d.city || d.locality || d.principalSubdivision;
      if (place) found = d.countryName ? place + ', ' + d.countryName : place;
    } catch { /* try the second service */ }
    if (!found) {
      try {
        const d = await cached('rev2:' + key, 24 * 3600e3, () =>
          fetchJson('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat=' + lat + '&lon=' + lon));
        const a = (d && d.address) || {};
        const place = a.city || a.town || a.village || a.municipality || a.county || a.state;
        if (place) found = a.country ? place + ', ' + a.country : place;
      } catch { /* keep coordinates as the name */ }
    }
    if (found) name = found;
    return { lat, lon, name, source: 'browser', named: !!found };
  }
  // fallback: approximate location from this phone's public IP address
  const d = await cached('ip', 30 * 60e3, () => fetchJson('https://ipwho.is/'));
  if (!d || d.success === false || !Number.isFinite(Number(d.latitude))) throw new ApiError('Location lookup failed');
  return { lat: Number(d.latitude), lon: Number(d.longitude), name: [d.city, d.country].filter(Boolean).join(', ') || 'Unknown', source: 'ip' };
}

// ---------------------------------------------------------------- weather (Open-Meteo)

const WMO = {
  0: ['Clear sky', '☀️'], 1: ['Mainly clear', '🌤️'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁️'],
  45: ['Fog', '🌫️'], 48: ['Rime fog', '🌫️'],
  51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Heavy drizzle', '🌧️'],
  56: ['Freezing drizzle', '🌧️'], 57: ['Heavy freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'],
  66: ['Freezing rain', '🌧️'], 67: ['Heavy freezing rain', '🌧️'],
  71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Light showers', '🌦️'], 81: ['Showers', '🌧️'], 82: ['Violent showers', '⛈️'],
  85: ['Snow showers', '🌨️'], 86: ['Heavy snow showers', '❄️'],
  95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm, hail', '⛈️'], 99: ['Thunderstorm, heavy hail', '⛈️']
};

function sky(code) {
  const [text, icon] = WMO[code] || ['Unknown', '❔'];
  return { sky: text, icon };
}

function normalizeWeather(raw) {
  const cur = raw.current;
  const hourly = raw.hourly;
  if (!cur || !hourly || !Array.isArray(hourly.time)) throw new Error('Unexpected weather response');

  const hours = [];
  for (let i = 0; i < hourly.time.length && hours.length < 12; i++) {
    if (hourly.time[i] > cur.time) {
      hours.push({
        time: hourly.time[i].slice(11, 16),
        date: hourly.time[i].slice(0, 10),
        feelsLike: Math.round(hourly.apparent_temperature[i]),
        wind: Math.round(hourly.wind_speed_10m[i]),
        ...sky(hourly.weather_code[i])
      });
    }
  }

  return {
    timezone: raw.timezone,
    current: {
      feelsLike: Math.round(cur.apparent_temperature),
      wind: Math.round(cur.wind_speed_10m),
      ...sky(cur.weather_code)
    },
    hours
  };
}

async function handleWeather(q) {
  const lat = num(q.get('lat'), -90, 90, 'lat');
  const lon = num(q.get('lon'), -180, 180, 'lon');
  const url =
    'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
    '&current=apparent_temperature,weather_code,wind_speed_10m' +
    '&hourly=apparent_temperature,weather_code,wind_speed_10m' +
    '&forecast_days=2&timezone=auto&wind_speed_unit=kmh&temperature_unit=celsius';
  try {
    return await cached('wx:' + lat.toFixed(2) + ',' + lon.toFixed(2), 10 * 60e3, async () => normalizeWeather(await fetchJson(url)));
  } catch (err) {
    throw new ApiError('Weather unavailable (' + (err.name === 'AbortError' ? 'timeout' : err.message) + ')');
  }
}

// ---------------------------------------------------------------- news (downloaded by the Apps Script)

async function handleNews(q) {
  const section = q.get('section');
  if (!['ro', 'world', 'motorsport', 'it'].includes(section)) throw new ApiError('Unknown news section');
  const data = await bridge({ action: 'news', section });
  return { items: data.items || [], feed: data.feed };
}

// ---------------------------------------------------------------- entry point used by lib.js

export async function standaloneApi(path, { method = 'GET', body } = {}) {
  const u = new URL(path, 'http://x');
  switch (u.pathname) {
    case '/api/status': return { configured: !!loadConfig() };
    case '/api/tasks': return handleTasks(method, body || {});
    case '/api/place': return handlePlace(u.searchParams);
    case '/api/weather': return handleWeather(u.searchParams);
    case '/api/news': return handleNews(u.searchParams);
    default: throw new ApiError('Not found');
  }
}
