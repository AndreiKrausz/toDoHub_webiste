// Settings page - phone version only (the laptop version is configured in config.json).
import { el, api } from '../lib.js';
import { loadConfig, saveConfig, clearConfig, resetTransport } from '../standalone.js';

let runId = 0;

function mount(container) {
  const myRun = ++runId;
  const saved = loadConfig();

  const url = el('input', { id: 'set-url', type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://script.google.com/macros/s/.../exec' });
  const token = el('input', { id: 'set-token', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: saved ? '(saved on this phone - leave empty to keep it)' : 'the TOKEN from Code.gs' });
  url.value = saved ? saved.url : '';
  const msg = el('div', { class: 'settings-msg', role: 'status', 'aria-live': 'polite' });
  const say = (text, isError) => { if (myRun !== runId) return; msg.textContent = text; msg.className = 'settings-msg' + (isError ? ' error-text' : ''); };

  const save = el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: () => {
    try {
      const t = token.value.trim() || (loadConfig() || {}).token;
      saveConfig(url.value, t);
      token.value = '';
      token.placeholder = '(saved on this phone - leave empty to keep it)';
      say('Saved on this phone. Press "Test connection" to check it.', false);
    } catch (err) { say(err.message, true); }
  } });

  const test = el('button', { class: 'btn', type: 'button', text: 'Test connection', onclick: async () => {
    if (!loadConfig()) return say('Save the Script URL and token first.', true);
    test.disabled = true;
    say('Testing…', false);
    try {
      resetTransport();
      const data = await api('/api/tasks');
      say('Connected. ' + data.tasks.length + ' tasks in your sheet' + (data.scriptVersion ? ' (script version ' + data.scriptVersion + ')' : '') + '.' +
        (data.outdated ? ' The script on Google is OLD: paste the new Code.gs and redeploy a new version.' : ''), !!data.outdated);
    } catch (err) { say(err.message, true); }
    test.disabled = false;
  } });

  const forget = el('button', { class: 'btn', type: 'button', text: 'Forget on this phone', onclick: () => {
    clearConfig();
    url.value = '';
    token.value = '';
    token.placeholder = 'the TOKEN from Code.gs';
    say('Removed from this phone.', false);
  } });

  container.append(
    el('section', { class: 'settings' },
      el('h2', { text: 'Settings' }),
      el('p', { class: 'muted' }, 'These two values connect the app to your Google Sheet. They are stored only in this browser on this phone, never anywhere else.'),
      el('label', { for: 'set-url' }, 'Script URL', url),
      el('label', { for: 'set-token' }, 'Token', token),
      el('div', { class: 'row' }, save, test, forget),
      msg,
      el('p', { class: 'muted small' }, 'Tip: in Chrome, open the menu (⋮) and choose "Install app" (or "Add to Home screen") to get an icon on your phone.')
    )
  );
}

function unmount() { runId++; }

export default { id: 'settings', label: 'Settings', mount, unmount };
