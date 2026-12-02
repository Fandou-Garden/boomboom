const MODE_KEY = 'boomboom.developer.v1';

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function setupDeveloperMode({ readLive, readSnapshot, getCanvas }) {
  const $ = (id) => document.getElementById(id);
  const tools = $('gameTools');
  const settings = $('gameSettings');
  const toggle = $('developerToggle');
  const hud = $('developerHud');
  const live = $('developerLive');
  const status = $('developerStatus');
  const captureButton = $('developerCapture');
  const jsonButton = $('developerJson');
  const pngButton = $('developerPng');
  let last = null;
  let timer = 0;

  const refresh = () => {
    if (document.hidden) return;
    const line = readLive();
    if (live.textContent !== line) live.textContent = line;
  };

  const capture = () => {
    if (hud.hidden || captureButton.disabled) return;
    const state = readSnapshot();
    const time = state.capturedAt.replace(/[:.]/g, '-');
    const snap = { name: `boomboom-${time}-${state.scene}`, json: JSON.stringify(state, null, 2), png: null };
    last = snap;
    jsonButton.disabled = false;
    pngButton.disabled = true;

    const canvas = getCanvas();
    if (!canvas) {
      status.textContent = '场景状态已抓取';
      return;
    }

    captureButton.disabled = true;
    status.textContent = '正在保存战场画面…';
    const complete = (blob) => {
      if (last !== snap) return;
      snap.png = blob;
      captureButton.disabled = false;
      pngButton.disabled = !blob;
      status.textContent = blob ? '战场画面和状态已抓取' : '状态已抓取，画面无法导出';
    };
    try { canvas.toBlob(complete, 'image/png'); } catch { complete(null); }
  };

  const setEnabled = (enabled) => {
    hud.hidden = !enabled;
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.textContent = `开发者模式 · ${enabled ? '开启' : '关闭'}`;
    settings.open = false;
    window.clearInterval(timer);
    if (enabled) {
      refresh();
      timer = window.setInterval(refresh, 250);
      window.__GUNNY_DEV__ = Object.freeze({
        snapshot: () => JSON.parse(JSON.stringify(readSnapshot())),
        capture,
      });
    } else {
      last = null;
      status.textContent = '';
      captureButton.disabled = false;
      jsonButton.disabled = true;
      pngButton.disabled = true;
      delete window.__GUNNY_DEV__;
    }
  };

  toggle.addEventListener('click', () => {
    const enabled = hud.hidden;
    setEnabled(enabled);
    try { sessionStorage.setItem(MODE_KEY, enabled ? '1' : '0'); } catch { /* storage disabled */ }
    settings.querySelector('summary')?.focus();
  });
  window.addEventListener('keydown', (event) => {
    if (hud.hidden || event.repeat || event.key !== 'F8') return;
    event.preventDefault();
    capture();
  });
  captureButton.addEventListener('click', capture);
  jsonButton.addEventListener('click', () => {
    if (last) download(`${last.name}.json`, new Blob([last.json], { type: 'application/json' }));
  });
  pngButton.addEventListener('click', () => {
    if (last?.png) download(`${last.name}.png`, last.png);
  });

  let enabled = false;
  try { enabled = sessionStorage.getItem(MODE_KEY) === '1'; } catch { /* storage disabled */ }
  setEnabled(enabled);
  tools.hidden = false;
}
