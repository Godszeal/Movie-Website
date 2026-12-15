// Profiles: each person on a shared phone/TV gets their own My List, Continue
// Watching and alerts. Everything is stored on this device.
(function () {
  var STORE = 'hemora_profiles_v1';
  var COLORS = ['#e50914', '#2563eb', '#46d369', '#f5a623', '#a855f7', '#14b8a6'];
  var MAX = 5;

  function read() { try { return JSON.parse(localStorage.getItem(STORE)); } catch (e) { return null; } }
  function write() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]; }); }

  var state = read();
  if (!state || !Array.isArray(state.list) || !state.list.length) {
    state = { list: [{ id: 'p1', name: 'Guest', color: COLORS[0] }], current: 'p1' };
    write();
  }

  function current() {
    return state.list.find(function (p) { return p.id === state.current; }) || state.list[0];
  }
  // The first profile keeps the old watchlist key, so existing lists are not lost.
  function key(base) {
    var id = current().id;
    return base === 'watchlist' && id === 'p1' ? 'cinemind_watchlist' : 'hemora_' + base + '_' + id;
  }

  // My List now follows the active profile.
  var utils = window.CineMind && window.CineMind.utils;
  if (utils) {
    utils.getWatchlist = function () { try { return JSON.parse(localStorage.getItem(key('watchlist')) || '[]'); } catch (e) { return []; } };
    utils.setWatchlist = function (list) { try { localStorage.setItem(key('watchlist'), JSON.stringify(list)); } catch (e) {} };
    utils.isInWatchlist = function (id) { return !!id && utils.getWatchlist().some(function (w) { return String(w.subjectId) === String(id); }); };
  }

  function initial(p) { return esc((p.name || '?').trim().charAt(0).toUpperCase() || '?'); }

  function switchTo(id) {
    if (!state.list.some(function (p) { return p.id === id; })) return;
    state.current = id; write();
    try { sessionStorage.setItem('hemora_picked', '1'); } catch (e) {}
    location.reload();
  }

  function save(id, name, color) {
    name = String(name || '').trim().slice(0, 14);
    if (!name) return false;
    var p = state.list.find(function (x) { return x.id === id; });
    if (p) { p.name = name; p.color = color; }
    else if (state.list.length < MAX) { id = 'p' + Date.now().toString(36); state.list.push({ id: id, name: name, color: color }); }
    write();
    return id;
  }

  function remove(id) {
    if (state.list.length < 2) return;
    state.list = state.list.filter(function (p) { return p.id !== id; });
    ['progress', 'notifs', 'seen', 'lastcheck'].forEach(function (b) { try { localStorage.removeItem('hemora_' + b + '_' + id); } catch (e) {} });
    if (id !== 'p1') { try { localStorage.removeItem('hemora_watchlist_' + id); } catch (e) {} }
    if (state.current === id) state.current = state.list[0].id;
    write();
  }

  var overlay = null;
  function close() { if (overlay) { overlay.remove(); overlay = null; document.body.style.overflow = ''; } }

  function view(mode, editing) {
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'nf-profiles';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      document.body.appendChild(overlay);
      document.body.style.overflow = 'hidden';
    }
    if (mode === 'form') return form(editing);
    var manage = mode === 'manage';
    overlay.innerHTML =
      '<div class="nf-profiles-inner"><h2>' + (manage ? 'Manage profiles' : "Who's watching?") + '</h2><div class="nf-profile-grid">' +
      state.list.map(function (p) {
        return '<button type="button" class="nf-ptile' + (p.id === state.current ? ' is-current' : '') + '" data-id="' + esc(p.id) + '">' +
          '<span class="nf-pavatar" style="background:' + esc(p.color) + '">' + initial(p) + (manage ? '<i class="fas fa-pen"></i>' : '') + '</span><span class="nf-pname">' + esc(p.name) + '</span></button>';
      }).join('') +
      (state.list.length < MAX ? '<button type="button" class="nf-ptile" data-add="1"><span class="nf-pavatar nf-padd"><i class="fas fa-plus"></i></span><span class="nf-pname">Add profile</span></button>' : '') +
      '</div><div class="nf-profiles-actions"><button type="button" class="nf-pbtn" data-manage="' + (manage ? '0' : '1') + '">' + (manage ? 'Done' : 'Manage profiles') + '</button>' +
      (manage ? '' : '<button type="button" class="nf-pbtn nf-pghost" data-close="1">Close</button>') + '</div></div>';
    overlay.onclick = function (e) {
      var t = e.target.closest('button'); if (!t) return;
      if (t.dataset.close) return close();
      if (t.dataset.manage) return view(t.dataset.manage === '1' ? 'manage' : 'pick');
      if (t.dataset.add) return view('form', null);
      if (t.dataset.id) return manage ? view('form', t.dataset.id) : switchTo(t.dataset.id);
    };
  }

  function form(id) {
    var p = id ? state.list.find(function (x) { return x.id === id; }) : null;
    var color = p ? p.color : COLORS[state.list.length % COLORS.length];
    overlay.innerHTML =
      '<div class="nf-profiles-inner nf-pform"><h2>' + (p ? 'Edit profile' : 'Add profile') + '</h2>' +
      '<span class="nf-pavatar nf-pbig" id="nf-pprev" style="background:' + esc(color) + '">' + (p ? initial(p) : '?') + '</span>' +
      '<input id="nf-pname" type="text" maxlength="14" placeholder="Name" value="' + esc(p ? p.name : '') + '" autocomplete="off" />' +
      '<div class="nf-pcolors">' + COLORS.map(function (c) { return '<button type="button" class="nf-pcolor' + (c === color ? ' on' : '') + '" data-color="' + c + '" style="background:' + c + '" aria-label="Colour"></button>'; }).join('') + '</div>' +
      '<div class="nf-profiles-actions"><button type="button" class="nf-pbtn" data-save="1">Save</button><button type="button" class="nf-pbtn nf-pghost" data-back="1">Cancel</button>' +
      (p && state.list.length > 1 ? '<button type="button" class="nf-pbtn nf-pdanger" data-del="1">Delete profile</button>' : '') + '</div></div>';
    var input = overlay.querySelector('#nf-pname'), prev = overlay.querySelector('#nf-pprev');
    input.addEventListener('input', function () { prev.textContent = input.value.trim().charAt(0).toUpperCase() || '?'; });
    overlay.onclick = function (e) {
      var t = e.target.closest('button'); if (!t) return;
      if (t.dataset.color) {
        color = t.dataset.color; prev.style.background = color;
        overlay.querySelectorAll('.nf-pcolor').forEach(function (b) { b.classList.toggle('on', b === t); });
      }
      if (t.dataset.back) view('manage');
      if (t.dataset.save) {
        var saved = save(id, input.value, color);
        if (!saved) { input.focus(); return; }
        if (!p) return switchTo(saved);
        view('manage');
        paintAvatar();
      }
      if (t.dataset.del && window.confirm('Delete "' + p.name + '" and its list and history?')) {
        var wasCurrent = state.current === id;
        remove(id);
        if (wasCurrent) location.reload(); else view('manage');
      }
    };
    setTimeout(function () { if (!p) input.focus(); }, 50);
  }

  function paintAvatar() {
    var btn = document.querySelector('.nf-avatar');
    if (!btn) return;
    var p = current();
    btn.style.background = p.color;
    btn.textContent = (p.name || '?').trim().charAt(0).toUpperCase();
    btn.setAttribute('aria-label', 'Profile: ' + p.name);
  }

  function mountAvatar() {
    var right = document.querySelector('.cs-nav-right');
    if (!right || right.querySelector('.nf-avatar')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nf-avatar';
    btn.addEventListener('click', function () { view('pick'); });
    var menu = right.querySelector('#mobile-menu-btn');
    right.insertBefore(btn, menu || null);
    paintAvatar();
  }

  document.addEventListener('DOMContentLoaded', function () {
    mountAvatar();
    var picked = false;
    try { picked = sessionStorage.getItem('hemora_picked') === '1'; } catch (e) {}
    // With more than one profile, ask who is watching once per visit.
    if (state.list.length > 1 && !picked && !/watch\.html/.test(location.pathname)) {
      try { sessionStorage.setItem('hemora_picked', '1'); } catch (e) {}
      view('pick');
    }
  });

  window.HemoraProfiles = { current: current, key: key, list: function () { return state.list.slice(); }, open: function () { view('pick'); } };
})();
