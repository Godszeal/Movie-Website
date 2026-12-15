// Continue Watching + new-episode alerts. Stored per profile on this device.
(function () {
  var P = window.HemoraProfiles;
  var utils = window.CineMind && window.CineMind.utils;
  var api = window.CineMind && window.CineMind.api;
  if (!P) return;

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]; }); }
  function getJson(k, fallback) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch (e) { return fallback; } }
  function setJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---------------- Continue Watching ---------------- */
  var lastWrite = {};
  function map() { return getJson(P.key('progress'), {}); }

  // entry: subjectId, detailPath, title, poster, subjectType, season, episode, t, dur, offlineId
  function record(entry, force) {
    if (!entry || !entry.subjectId || !entry.dur || !isFinite(entry.dur)) return;
    var id = String(entry.subjectId);
    var now = Date.now();
    if (!force && now - (lastWrite[id] || 0) < 5000) return;
    lastWrite[id] = now;
    var all = map();
    all[id] = {
      subjectId: id, detailPath: entry.detailPath || '', title: entry.title || '', poster: entry.poster || '',
      subjectType: entry.subjectType || 1, season: entry.season || 0, episode: entry.episode || 0,
      t: Math.floor(entry.t || 0), dur: Math.floor(entry.dur), offlineId: entry.offlineId || null, updatedAt: now
    };
    setJson(P.key('progress'), all);
  }

  // Watched to the end: movies leave the row; series jump to the next episode.
  function finish(entry, next) {
    var id = String(entry.subjectId);
    var all = map();
    if (next) {
      all[id] = { subjectId: id, detailPath: entry.detailPath || '', title: entry.title || '', poster: entry.poster || '',
        subjectType: 2, season: next.season, episode: next.episode, t: 0, dur: 0, next: true, offlineId: null, updatedAt: Date.now() };
    } else delete all[id];
    lastWrite[id] = Date.now();
    setJson(P.key('progress'), all);
  }

  function get(subjectId, season, episode) {
    var e = map()[String(subjectId)];
    if (e && (e.season | 0) === (season | 0) && (e.episode | 0) === (episode | 0)) return e;
    return null;
  }

  function remove(subjectId) { var all = map(); delete all[String(subjectId)]; setJson(P.key('progress'), all); }

  function list() {
    return Object.keys(map()).map(function (k) { return map()[k]; })
      .filter(function (e) { return e.next || e.t >= 5; })
      .sort(function (a, b) { return b.updatedAt - a.updatedAt; }).slice(0, 15);
  }

  function watchHref(e) {
    if (e.offlineId && navigator.onLine === false) return 'watch.html?id=' + encodeURIComponent(e.subjectId) + '&offline=' + encodeURIComponent(e.offlineId);
    var q = 'watch.html?id=' + encodeURIComponent(e.subjectId) + '&detailPath=' + encodeURIComponent(e.detailPath || '');
    if (e.season && e.episode) q += '&season=' + e.season + '&episode=' + e.episode;
    return q;
  }

  function continueSection() {
    var items = list();
    if (!items.length) return '';
    var cards = items.map(function (e) {
      var pct = e.dur ? Math.min(100, Math.max(3, Math.round(e.t / e.dur * 100))) : 0;
      var img = utils.imageUrl(e.poster, utils.placeholderImage());
      return '<a href="' + esc(watchHref(e)) + '" class="cs-movie-card nf-cw-card" data-subject-id="' + esc(e.subjectId) + '">' +
        '<div class="cs-card-poster"><img src="' + esc(img) + '" alt="' + esc(e.title) + '" loading="lazy" decoding="async" onerror="this.src=\'' + utils.placeholderImage() + '\'" />' +
        '<div class="cs-card-overlay"><div class="cs-card-play"><i class="fas fa-play"></i></div></div>' +
        '<button type="button" class="nf-cw-remove" data-cw-remove="' + esc(e.subjectId) + '" aria-label="Remove from Continue Watching"><i class="fas fa-xmark"></i></button>' +
        (e.season ? '<span class="nf-cw-label">' + (e.next ? 'Next · ' : '') + 'S' + e.season + ' E' + e.episode + '</span>' : '') +
        (pct ? '<div class="nf-progress"><i style="width:' + pct + '%"></i></div>' : '') +
        '</div></a>';
    }).join('');
    return '<section class="cs-carousel-section" data-section="Continue Watching" id="cw-section">' +
      '<div class="cs-section-header"><h2 class="cs-section-title">Continue Watching for ' + esc(P.current().name) + '</h2>' +
      '<div class="cs-carousel-nav"><button class="cs-carousel-btn cs-carousel-prev" data-target="continue-watching" aria-label="Previous"><i class="fas fa-chevron-left"></i></button>' +
      '<button class="cs-carousel-btn cs-carousel-next" data-target="continue-watching" aria-label="Next"><i class="fas fa-chevron-right"></i></button></div></div>' +
      '<div class="cs-carousel" id="continue-watching"><div class="cs-carousel-track">' + cards + '</div></div></section>';
  }

  document.addEventListener('click', function (event) {
    var btn = event.target.closest && event.target.closest('[data-cw-remove]');
    if (!btn) return;
    event.preventDefault(); event.stopPropagation();
    remove(btn.dataset.cwRemove);
    var card = btn.closest('.nf-cw-card');
    if (card) card.remove();
    var section = document.getElementById('cw-section');
    if (section && !section.querySelector('.nf-cw-card')) section.remove();
  }, true);

  /* ---------------- New-episode alerts ---------------- */
  function notifs() { return getJson(P.key('notifs'), []); }
  function unread() { return notifs().filter(function (n) { return !n.read; }).length; }

  function episodeInfo(data) {
    var subject = (data && data.subject) || {};
    var seasons = (data && data.seasons) || subject.seasons || subject.episodeList || [];
    if (!Array.isArray(seasons)) return null;
    var total = 0, lastSeason = 0, lastEp = 0;
    seasons.forEach(function (s, i) {
      var number = Number(s.se || s.season || s.seasonNumber || i + 1);
      var explicit = s.episodes || s.episodeList || s.subjectList || s.items || s.contents;
      var count = Array.isArray(explicit) && explicit.length ? explicit.length : Number(s.maxEp || s.episodeCount || s.episodeNum || 0);
      total += count;
      if (count > 0 && number >= lastSeason) { lastSeason = number; lastEp = count; }
    });
    return total ? { total: total, season: lastSeason, episode: lastEp } : null;
  }

  function followed() {
    var found = {};
    utils.getWatchlist().forEach(function (w) {
      if (w.subjectType === 2 || w.subjectType === 'series') found[String(w.subjectId)] = { id: String(w.subjectId), title: w.title, poster: w.poster };
    });
    var all = map();
    Object.keys(all).forEach(function (k) {
      if (all[k].subjectType === 2) found[k] = found[k] || { id: k, title: all[k].title, poster: all[k].poster };
    });
    return Object.keys(found).slice(0, 15).map(function (k) { return found[k]; });
  }

  function addNotification(n) {
    var all = notifs();
    all.unshift(n);
    setJson(P.key('notifs'), all.slice(0, 30));
    paintBell();
    if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      navigator.serviceWorker.ready.then(function (reg) {
        reg.showNotification(n.title, { body: n.text, icon: '/assets/icons/icon-192.png', badge: '/assets/icons/icon-192.png', tag: 'ep-' + n.subjectId, data: { url: '/details.html?id=' + encodeURIComponent(n.subjectId) } });
      }).catch(function () {});
    }
  }

  async function checkNewEpisodes(opts) {
    if (!api || navigator.onLine === false) return 0;
    var stampKey = P.key('lastcheck');
    var force = opts && opts.force;
    if (!force && Date.now() - Number(localStorage.getItem(stampKey) || 0) < 3 * 3600 * 1000) return 0;
    try { localStorage.setItem(stampKey, String(Date.now())); } catch (e) {}
    var seen = getJson(P.key('seen'), {});
    var added = 0;
    var list = followed();
    for (var i = 0; i < list.length; i++) {
      try {
        var res = await api.getDetailsFresh(list[i].id);
        var info = episodeInfo(res && res.data);
        if (!info) continue;
        var before = seen[list[i].id];
        seen[list[i].id] = info.total;
        if (before && info.total > before) {
          var extra = info.total - before;
          addNotification({
            id: list[i].id + '-' + info.total, subjectId: list[i].id, title: list[i].title || 'New episode',
            poster: list[i].poster || '', time: Date.now(), read: false,
            text: extra > 1 ? extra + ' new episodes — latest is S' + info.season + ' E' + info.episode : 'New episode: S' + info.season + ' E' + info.episode + ' is out'
          });
          added++;
        }
      } catch (e) {}
    }
    setJson(P.key('seen'), seen);
    return added;
  }

  var bell = null, panel = null;
  function paintBell() {
    if (!bell) return;
    var n = unread();
    var badge = bell.querySelector('.nf-badge');
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.hidden = n === 0;
  }

  function ago(ts) {
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'now'; if (m < 60) return m + 'm ago';
    var h = Math.round(m / 60); if (h < 24) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  function openPanel() {
    if (panel) { panel.remove(); panel = null; return; }
    var all = notifs();
    panel = document.createElement('div');
    panel.className = 'nf-notif-panel';
    var canAsk = 'Notification' in window && Notification.permission === 'default';
    panel.innerHTML = '<div class="nf-notif-head"><strong>Alerts</strong>' + (all.length ? '<button type="button" data-clear="1">Clear</button>' : '') + '</div>' +
      (all.length ? all.map(function (n) {
        return '<a class="nf-notif' + (n.read ? '' : ' unread') + '" href="details.html?id=' + encodeURIComponent(n.subjectId) + '">' +
          '<img src="' + esc(utils.imageUrl(n.poster, utils.placeholderImage(60, 90, ''))) + '" alt="" /><span><b>' + esc(n.title) + '</b><small>' + esc(n.text) + '</small><em>' + ago(n.time) + '</em></span></a>';
      }).join('') : '<p class="nf-notif-empty">No alerts yet. Add a series to My List and you will see here when a new episode arrives.</p>') +
      (canAsk ? '<button type="button" class="nf-notif-ask" data-ask="1">Also show alerts on my phone</button>' : '');
    document.body.appendChild(panel);
    setJson(P.key('notifs'), all.map(function (n) { n.read = true; return n; }));
    paintBell();
    panel.addEventListener('click', function (e) {
      if (e.target.closest('[data-clear]')) { setJson(P.key('notifs'), []); panel.remove(); panel = null; paintBell(); }
      if (e.target.closest('[data-ask]')) { Notification.requestPermission().then(function () { panel && panel.remove(); panel = null; }); }
    });
    setTimeout(function () {
      document.addEventListener('click', function away(e) {
        if (panel && !panel.contains(e.target) && !e.target.closest('.nf-bell')) { panel.remove(); panel = null; }
        if (!panel) document.removeEventListener('click', away);
      });
    }, 0);
  }

  function mountBell() {
    var right = document.querySelector('.cs-nav-right');
    if (!right || right.querySelector('.nf-bell')) return;
    bell = document.createElement('button');
    bell.type = 'button';
    bell.className = 'nf-bell';
    bell.setAttribute('aria-label', 'Alerts');
    bell.innerHTML = '<i class="fas fa-bell"></i><span class="nf-badge" hidden>0</span>';
    bell.addEventListener('click', openPanel);
    var avatar = right.querySelector('.nf-avatar');
    right.insertBefore(bell, avatar || right.querySelector('#mobile-menu-btn') || null);
    paintBell();
  }

  document.addEventListener('DOMContentLoaded', function () {
    mountBell();
    if (/watch\.html/.test(location.pathname)) return;
    var idle = window.requestIdleCallback || function (fn) { setTimeout(fn, 2500); };
    idle(function () { checkNewEpisodes().catch(function () {}); }, { timeout: 6000 });
  });

  window.HemoraActivity = { record: record, finish: finish, get: get, remove: remove, list: list, continueSection: continueSection, checkNewEpisodes: checkNewEpisodes, unread: unread };
})();
