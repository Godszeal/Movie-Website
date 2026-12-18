var components = window.CineMind && window.CineMind.components;
var cfg = window.CineMind && window.CineMind.config;

var posterUrls = new Map();

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function posterFor(item) {
  if (!item.poster) return '';
  if (!posterUrls.has(item.id)) posterUrls.set(item.id, URL.createObjectURL(item.poster));
  return posterUrls.get(item.id);
}

function statusText(item) {
  const off = HemoraOffline;
  if (item.status === 'done') return `${off.formatBytes(item.size)} · ${item.quality || ''}`.replace(/ · $/, '');
  if (item.status === 'error') return item.error || 'Download failed';
  if (item.status === 'paused') return `Paused · ${off.percent(item)}%`;
  if (item.status === 'queued') return 'Starting…';
  return `Downloading ${off.percent(item)}% of ${off.formatBytes(item.size)}`;
}

function actionsFor(item) {
  const id = esc(item.id);
  if (item.status === 'done') {
    return `<a class="nf-dl-icon nf-dl-play" aria-label="Play" href="watch.html?id=${encodeURIComponent(item.subjectId)}&offline=${encodeURIComponent(item.id)}"><i class="fas fa-play"></i></a>
            <button type="button" class="nf-dl-icon" data-act="remove" data-id="${id}" aria-label="Delete download"><i class="fas fa-trash"></i></button>`;
  }
  const toggle = item.status === 'downloading' || item.status === 'queued'
    ? `<button type="button" class="nf-dl-icon" data-act="pause" data-id="${id}" aria-label="Pause"><i class="fas fa-pause"></i></button>`
    : `<button type="button" class="nf-dl-icon" data-act="resume" data-id="${id}" aria-label="Resume"><i class="fas fa-${item.status === 'error' ? 'rotate-right' : 'play'}"></i></button>`;
  return `${toggle}<button type="button" class="nf-dl-icon" data-act="remove" data-id="${id}" aria-label="Cancel and delete"><i class="fas fa-xmark"></i></button>`;
}

function rowHtml(item) {
  const pct = item.status === 'done' ? 100 : HemoraOffline.percent(item);
  const img = posterFor(item);
  const href = `details.html?id=${encodeURIComponent(item.subjectId)}`;
  return `
    <div class="nf-dl-row" data-id="${esc(item.id)}" data-status="${esc(item.status)}">
      <a class="nf-dl-poster" href="${item.status === 'done' ? `watch.html?id=${encodeURIComponent(item.subjectId)}&offline=${encodeURIComponent(item.id)}` : href}">
        ${img ? `<img src="${img}" alt="" />` : '<i class="fas fa-film"></i>'}
      </a>
      <div class="nf-dl-info">
        <h3>${esc(item.title)}${item.epLabel ? ` <span>${esc(item.epLabel)}</span>` : ''}</h3>
        <p class="nf-dl-status">${esc(statusText(item))}</p>
        ${item.status === 'done' ? '' : `<div class="nf-dl-bar"><i style="width:${pct}%"></i></div>`}
      </div>
      <div class="nf-dl-actions">${actionsFor(item)}</div>
    </div>`;
}

async function renderStorage() {
  const box = document.getElementById('downloads-storage');
  if (!box) return;
  const u = await HemoraOffline.usage();
  if (!u || !u.quota) { box.innerHTML = ''; return; }
  const pct = Math.max(1, Math.min(100, Math.round(u.used / u.quota * 100)));
  box.innerHTML = `<div class="nf-storage-bar"><i style="width:${pct}%"></i></div><p>${HemoraOffline.formatBytes(u.used)} used on this device · ${HemoraOffline.formatBytes(Math.max(0, u.quota - u.used))} free</p>`;
}

async function renderDownloads() {
  const container = document.getElementById('downloads-container');
  if (!container) return;
  if (!HemoraOffline.supported()) {
    container.innerHTML = components.emptyState('This browser cannot save movies for offline use. Try Chrome, or install the app.', 'fa-circle-exclamation');
    return;
  }
  const items = (await HemoraOffline.list()).sort((a, b) => b.createdAt - a.createdAt);
  if (!items.length) {
    container.innerHTML = components.emptyState('Nothing saved yet. Open a movie and tap Download to watch it without internet.', 'fa-download');
  } else {
    container.innerHTML = `<div class="nf-dl-list">${items.map(rowHtml).join('')}</div>`;
  }
  renderStorage();
}

async function initDownloads() {
  await cfg.loadConfig();
  const container = document.getElementById('downloads-container');
  if (!container) return;

  container.addEventListener('click', async event => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const id = button.dataset.id;
    if (button.dataset.act === 'pause') await HemoraOffline.pause(id);
    if (button.dataset.act === 'resume') await HemoraOffline.resume(id);
    if (button.dataset.act === 'remove') {
      if (!window.confirm('Delete this download from your device?')) return;
      await HemoraOffline.remove(id);
      if (posterUrls.has(id)) { URL.revokeObjectURL(posterUrls.get(id)); posterUrls.delete(id); }
      renderDownloads();
    }
  });

  let storageTimer = 0;
  window.addEventListener('hemora-offline', event => {
    const item = event.detail;
    if (!item || item.removed) return;
    const row = container.querySelector(`.nf-dl-row[data-id="${CSS.escape(item.id)}"]`);
    if (!row || row.dataset.status !== item.status) { renderDownloads(); return; }
    const pct = HemoraOffline.percent(item);
    const bar = row.querySelector('.nf-dl-bar i');
    if (bar) bar.style.width = pct + '%';
    const label = row.querySelector('.nf-dl-status');
    if (label) label.textContent = statusText(item);
    clearTimeout(storageTimer);
    storageTimer = setTimeout(renderStorage, 2000);
  });

  const smartRow = document.createElement('label');
  smartRow.className = 'nf-smart';
  smartRow.innerHTML = '<span><b>Smart downloads</b><small>When you are almost done with a downloaded episode, get the next one on Wi-Fi.</small></span><input type="checkbox" id="smart-dl" />';
  const box = smartRow.querySelector('input');
  box.checked = HemoraOffline.smart();
  box.addEventListener('change', () => HemoraOffline.setSmart(box.checked));
  container.parentNode.insertBefore(smartRow, container);

  renderDownloads();
}

document.addEventListener('DOMContentLoaded', initDownloads);
