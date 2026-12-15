// In-app downloads ("watch offline"). The video is fetched in 4 MB pieces through
// /api/proxy and kept in IndexedDB, so it can pause, resume and survive a refresh.
// The service worker plays it back from /offline-media/<id>.
(function () {
  var CHUNK = 4 * 1024 * 1024;
  var WORKERS = 3;
  var active = new Map();   // id -> { cancelled, controllers:Set }
  var wakeLock = null;
  var pill = null;

  function utils() { return window.CineMind && window.CineMind.utils; }
  function api() { return window.CineMind && window.CineMind.api; }

  function supported() {
    return 'serviceWorker' in navigator && 'indexedDB' in window && !!window.HemoraDB;
  }

  function makeId(subjectId, season, episode) {
    return season && episode ? subjectId + '-s' + season + 'e' + episode : String(subjectId);
  }

  function emit(item) {
    window.dispatchEvent(new CustomEvent('hemora-offline', { detail: item }));
    updatePill();
  }

  function formatBytes(n) {
    if (!n) return '0 MB';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    var v = n / Math.pow(1024, i);
    return (v >= 100 || i < 2 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i];
  }

  function percent(item) {
    return item.size ? Math.min(100, Math.floor((item.done * CHUNK) / item.size * 100)) : 0;
  }

  async function holdScreen() {
    try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', function () { wakeLock = null; }); } } catch (e) {}
  }
  function releaseScreen() {
    if (active.size === 0 && wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
  }

  async function fetchBlob(url, range, signal) {
    var res = await fetch(url, { headers: { Range: range }, signal: signal, cache: 'no-store' });
    return res;
  }

  async function refreshSource(item) {
    // Video links expire; ask for a new one and pick the same quality again.
    var media = await api().getMedia(item.subjectId, item.detailPath, item.season || undefined, item.episode || undefined);
    var variants = utils().getDownloadVariants(media);
    var same = variants.find(function (v) { return String(v.quality) === String(item.quality); }) || variants[0];
    if (!same) throw new Error('This video is no longer available.');
    item.rawUrl = same.rawUrl;
    await HemoraDB.putItem(item);
  }

  async function downloadChunk(item, index, state) {
    var start = index * CHUNK;
    var end = item.size ? Math.min(item.size - 1, start + CHUNK - 1) : start + CHUNK - 1;
    var attempt = 0;
    while (true) {
      if (state.cancelled) throw new Error('cancelled');
      var controller = new AbortController();
      state.controllers.add(controller);
      var stall = setTimeout(function () { controller.abort(); }, 45000);
      try {
        var res = await fetchBlob(utils().proxyUrl(item.rawUrl), 'bytes=' + start + '-' + end, controller.signal);
        if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410) {
          if (attempt >= 1) throw new Error('The video link was refused (' + res.status + ').');
          await refreshSource(item);
          attempt++;
          continue;
        }
        if (res.status !== 206) {
          if (res.status === 200 && index === 0 && !item.size) throw new Error('This server does not allow pausing, so it cannot be saved in the app.');
          throw new Error('Download failed (' + res.status + ').');
        }
        var total = parseInt((res.headers.get('Content-Range') || '').split('/')[1], 10);
        if (!item.mime) {
          var ct = res.headers.get('Content-Type') || '';
          item.mime = /^video\//.test(ct) ? ct : (/\.webm(\?|$)/i.test(item.rawUrl) ? 'video/webm' : 'video/mp4');
        }
        var blob = await res.blob();
        if (!item.size && total) item.size = total;
        var expected = item.size ? Math.min(item.size - start, CHUNK) : blob.size;
        if (blob.size !== expected) throw new Error('Piece ' + index + ' arrived incomplete.');
        return blob;
      } catch (err) {
        if (state.cancelled) throw new Error('cancelled');
        attempt++;
        if (attempt > 5) throw err;
        await new Promise(function (r) { setTimeout(r, Math.min(8000, 800 * attempt * attempt)); });
      } finally {
        clearTimeout(stall);
        state.controllers.delete(controller);
      }
    }
  }

  async function run(id) {
    if (active.has(id)) return;
    var item = await HemoraDB.getItem(id);
    if (!item || item.status === 'done') return;
    var state = { cancelled: false, controllers: new Set() };
    active.set(id, state);
    item.status = 'downloading';
    item.error = '';
    await HemoraDB.putItem(item);
    emit(item);
    holdScreen();

    try {
      var have = new Set(await HemoraDB.chunkIndexes(id));
      if (!item.size) {   // the first piece also tells us the file size
        var first = await downloadChunk(item, 0, state);
        await HemoraDB.putChunk(id, 0, first);
        have.add(0);
        item.chunks = Math.ceil(item.size / CHUNK);
      }
      item.done = have.size;
      await HemoraDB.putItem(item);
      emit(item);

      var queue = [];
      for (var i = 0; i < item.chunks; i++) if (!have.has(i)) queue.push(i);
      var lastSave = 0;
      await Promise.all(Array.from({ length: WORKERS }, async function () {
        while (queue.length && !state.cancelled) {
          var index = queue.shift();
          var blob = await downloadChunk(item, index, state);
          await HemoraDB.putChunk(id, index, blob);
          item.done++;
          if (Date.now() - lastSave > 1500) { lastSave = Date.now(); HemoraDB.putItem(item).catch(function () {}); }
          emit(item);
        }
      }));
      if (state.cancelled) return;
      item.status = 'done';
      item.done = item.chunks;
      item.completedAt = Date.now();
      await HemoraDB.putItem(item);
    } catch (err) {
      if (!state.cancelled) {
        item.status = 'error';
        item.error = err && err.message || 'Download failed';
        queue = [];
        state.cancelled = true;
        state.controllers.forEach(function (c) { c.abort(); });
        await HemoraDB.putItem(item).catch(function () {});
      }
    } finally {
      active.delete(id);
      var latest = await HemoraDB.getItem(id).catch(function () { return null; });
      if (latest) emit(latest);
      releaseScreen();
    }
  }

  async function savePoster(url) {
    if (!url) return null;
    try {
      var res = await fetch(utils().proxyUrl(utils().imageUrl(url, url)), { cache: 'force-cache' });
      return res.ok ? await res.blob() : null;
    } catch (e) { return null; }
  }

  async function saveSubtitles(tracks) {
    var out = [];
    for (var i = 0; i < (tracks || []).length && i < 8; i++) {
      try {
        var res = await fetch(tracks[i].url, { cache: 'no-store' });
        if (res.ok) out.push({ label: tracks[i].label, language: tracks[i].language, format: tracks[i].format, text: await res.text() });
      } catch (e) {}
    }
    return out;
  }

  // opts: subject, subjectId, detailPath, season, episode, quality, rawUrl, subtitles
  async function start(opts) {
    if (!supported()) throw new Error('Offline downloads are not supported in this browser.');
    var id = makeId(opts.subjectId, opts.season, opts.episode);
    var existing = await HemoraDB.getItem(id);
    if (existing && existing.status === 'done') return { id: id, already: true };
    if (existing) { run(id); return { id: id, resumed: true }; }

    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}

    var u = utils();
    var title = u.getTitle(opts.subject) || 'Untitled';
    var item = {
      id: id,
      subjectId: opts.subjectId,
      detailPath: opts.detailPath,
      season: opts.season || 0,
      episode: opts.episode || 0,
      title: title,
      epLabel: opts.season && opts.episode ? 'S' + opts.season + ' E' + opts.episode : '',
      quality: opts.quality,
      rawUrl: opts.rawUrl,
      size: 0, chunks: 0, done: 0,
      status: 'queued', error: '',
      poster: await savePoster(u.getPoster ? u.getPoster(opts.subject) : null),
      subtitles: await saveSubtitles(opts.subtitles),
      createdAt: Date.now()
    };
    await HemoraDB.putItem(item);
    emit(item);
    run(id);
    return { id: id };
  }

  async function pause(id) {
    var state = active.get(id);
    var item = await HemoraDB.getItem(id);
    if (state) { state.cancelled = true; state.controllers.forEach(function (c) { c.abort(); }); }
    if (item && item.status !== 'done') { item.status = 'paused'; await HemoraDB.putItem(item); emit(item); }
  }

  async function resume(id) {
    var item = await HemoraDB.getItem(id);
    if (!item) return;
    if (active.has(id)) { var s = active.get(id); s.cancelled = true; s.controllers.forEach(function (c) { c.abort(); }); await new Promise(function (r) { setTimeout(r, 200); }); }
    item.status = 'queued'; item.error = '';
    await HemoraDB.putItem(item);
    run(id);
  }

  async function remove(id) {
    await pause(id);
    await new Promise(function (r) { setTimeout(r, 150); });
    await HemoraDB.deleteItem(id);
    window.dispatchEvent(new CustomEvent('hemora-offline', { detail: { id: id, removed: true } }));
    updatePill();
  }

  async function usage() {
    try {
      var e = await navigator.storage.estimate();
      return { used: e.usage || 0, quota: e.quota || 0 };
    } catch (e) { return null; }
  }

  // Downloads cut short by closing the page carry on from where they stopped.
  async function resumeInterrupted() {
    if (!supported() || navigator.onLine === false) return;
    var items = await HemoraDB.listItems().catch(function () { return []; });
    items.filter(function (i) { return (i.status === 'downloading' || i.status === 'queued') && !active.has(i.id); })
      .forEach(function (i) { run(i.id); });
  }

  // Small progress chip on every page while something is downloading.
  async function updatePill() {
    var downloading = active.size;
    if (!downloading) { if (pill) pill.hidden = true; return; }
    if (!pill) {
      pill = document.createElement('a');
      pill.className = 'nf-dl-pill';
      pill.href = 'downloads.html';
      document.body.appendChild(pill);
    }
    var items = await Promise.all(Array.from(active.keys()).map(function (id) { return HemoraDB.getItem(id); }));
    items = items.filter(Boolean);
    if (!items.length) { pill.hidden = true; return; }
    var first = items[0];
    pill.hidden = false;
    pill.innerHTML = '<i class="fas fa-arrow-down"></i><span>' + (items.length > 1 ? items.length + ' downloads' : '') +
      (items.length === 1 ? 'Downloading ' + percent(first) + '%' : '') + '</span>';
  }

  window.HemoraOffline = {
    supported: supported, start: start, pause: pause, resume: resume, remove: remove,
    usage: usage, formatBytes: formatBytes, percent: percent, makeId: makeId,
    isActive: function (id) { return active.has(id); },
    get: function (id) { return HemoraDB.getItem(id); },
    list: function () { return HemoraDB.listItems(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(resumeInterrupted, 800); });
  else setTimeout(resumeInterrupted, 800);
  window.addEventListener('online', resumeInterrupted);
})();
