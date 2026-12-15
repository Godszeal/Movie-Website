var cfg = window.CineMind && window.CineMind.config;
var api = window.CineMind && window.CineMind.api;
var utils = window.CineMind && window.CineMind.utils;
var components = window.CineMind && window.CineMind.components;

async function initApp() {
  const config = await cfg.loadConfig();
  if (!config) return;
  initSiteIdentity(config);
  initNavigation();
  initSearchSuggestions();
  initMobileMenu();
  initWatchlistNav();
  initFooter();
  initSocialLinks();
  initNavScroll();
  initNavSearchLink();
  initPrefetch();
  loadOfflineModules();
  initPwa();
}

// Pages that do not need the download engine load it once the browser is idle,
// so it never slows the first paint. It also resumes interrupted downloads.
function loadOfflineModules() {
  if (window.HemoraOffline || document.querySelector('script[src*="js/offline.js"]')) return;
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1500));
  idle(() => {
    ['js/offline-db.js?v=p7', 'js/offline.js?v=p7'].forEach(src => {
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      document.head.appendChild(script);
    });
  }, { timeout: 4000 });
}

// Load a title's data as soon as a finger or mouse lands on it, so the page opens instantly.
function initPrefetch() {
  const warm = event => {
    const link = event.target.closest && event.target.closest('a[href*="details.html?id="]');
    if (!link) return;
    const id = new URL(link.href, location.href).searchParams.get('id');
    const api = window.CineMind && window.CineMind.api;
    if (id && api && api.prefetchTitle) api.prefetchTitle(id);
  };
  document.addEventListener('pointerdown', warm, { passive: true });
  document.addEventListener('mouseover', warm, { passive: true });
  document.addEventListener('touchstart', warm, { passive: true });
}

// App install + offline support.
let installPrompt = null;
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
function initPwa() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    let registered = false;
    const register = () => { if (registered) return; registered = true; navigator.serviceWorker.register('/sw.js').catch(() => {}); };
    if (document.readyState === 'complete') register();
    else { window.addEventListener('load', register); setTimeout(register, 3000); }
  }
  initInstallCard();
  const right = document.querySelector('.cs-nav-right');
  if (!right || isStandalone()) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nf-install';
  button.hidden = true;
  button.innerHTML = '<i class="fas fa-download"></i><span>Install app</span>';
  right.prepend(button);

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  if (isIos) button.hidden = false;

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    button.hidden = false;
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; button.hidden = true; });
  button.addEventListener('click', async () => {
    if (installPrompt) {
      installPrompt.prompt();
      await installPrompt.userChoice.catch(() => {});
      installPrompt = null;
      button.hidden = true;
    } else {
      const toast = window.CineMind && window.CineMind.components && window.CineMind.components.toast;
      if (toast) toast('Tap the Share button, then "Add to Home Screen".', 'info', 6000);
    }
  });
}

// Pop-up card that invites first-time visitors to install the app.
function initInstallCard() {
  if (isStandalone() || /watch\.html/.test(location.pathname)) return;
  const KEY = 'hemora_install_dismissed';
  try { if (Date.now() - Number(localStorage.getItem(KEY) || 0) < 7 * 86400000) return; } catch (e) {}
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  let card = null;

  const hide = remember => {
    if (remember) { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} }
    if (card) { card.classList.remove('show'); const c = card; setTimeout(() => c.remove(), 300); card = null; }
  };

  const show = () => {
    if (card || isStandalone()) return;
    card = document.createElement('div');
    card.className = 'nf-install-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Install Hemora');
    card.innerHTML =
      '<button type="button" class="nf-ic-close" aria-label="Close"><i class="fas fa-xmark"></i></button>' +
      '<div class="nf-ic-top"><img src="/assets/icons/icon-192.png" alt="" width="64" height="64" />' +
      '<div class="nf-ic-title"><strong>Get the Hemora app</strong><span>Free · No app store needed · Tiny size</span></div></div>' +
      '<div class="nf-ic-grid">' +
      '<div><i class="fas fa-bolt"></i><b>Super fast</b><small>Opens in a blink</small></div>' +
      '<div><i class="fas fa-download"></i><b>Offline</b><small>Watch without data</small></div>' +
      '<div><i class="fas fa-bell"></i><b>Alerts</b><small>New episode ready</small></div>' +
      '<div><i class="fas fa-circle-play"></i><b>Resume</b><small>Continue anytime</small></div>' +
      '</div>' +
      '<div class="nf-ic-steps" hidden><b>On iPhone:</b> tap the <i class="fas fa-arrow-up-from-bracket"></i> Share button in Safari, then <b>Add to Home Screen</b>.</div>' +
      '<button type="button" class="nf-ic-install"><i class="fas fa-' + (isIos ? 'circle-info' : 'download') + '"></i> ' + (isIos ? 'Show me how' : 'Install app') + '</button>' +
      '<button type="button" class="nf-ic-later">Maybe later</button>';
    document.body.appendChild(card);
    requestAnimationFrame(() => card && card.classList.add('show'));
    card.querySelector('.nf-ic-close').addEventListener('click', () => hide(true));
    card.querySelector('.nf-ic-later').addEventListener('click', () => hide(true));
    card.querySelector('.nf-ic-install').addEventListener('click', async () => {
      if (installPrompt) {
        const prompt = installPrompt;
        installPrompt = null;
        prompt.prompt();
        const choice = await prompt.userChoice.catch(() => null);
        hide(!(choice && choice.outcome === 'accepted'));
      } else if (isIos) {
        card.querySelector('.nf-ic-steps').hidden = false;
        card.querySelector('.nf-ic-install').style.display = 'none';
      } else hide(false);
    });
  };

  window.addEventListener('appinstalled', () => hide(false));
  // Android/Chrome tells us when the app can be installed; iPhone has no such signal.
  window.addEventListener('beforeinstallprompt', () => setTimeout(show, 3500));
  if (isIos) setTimeout(show, 5000);
}

function initNavSearchLink() {
  const right = document.querySelector('.cs-nav-right');
  if (!right || !right.querySelector('.cs-search-box')) return;
  const link = document.createElement('a');
  link.href = 'search.html';
  link.className = 'cs-nav-icon-btn nf-search-link';
  link.setAttribute('aria-label', 'Search');
  link.innerHTML = '<i class="fas fa-search"></i>';
  right.prepend(link);
}

function initNavScroll() {
  const nav = document.querySelector('.cs-nav');
  if (!nav) return;
  const update = () => nav.classList.toggle('scrolled', window.scrollY > 10);
  window.addEventListener('scroll', update, { passive: true });
  update();
}

function initSiteIdentity(config) {
  const site = config.site || {};
  const footer = config.footer || {};
  const siteName = site.name || site.shortName || 'Hemora';
  const description = site.description || (config.seo && config.seo.defaultDescription) || '';

  document.querySelectorAll('[data-site-name]').forEach(element => {
    element.textContent = siteName;
  });
  document.querySelectorAll('[data-site-description]').forEach(element => {
    element.textContent = description;
  });

  const footerText = document.getElementById('footer-text');
  if (footerText && footer.text) {
    footerText.textContent = footer.text
      .replace(/\{siteName\}/g, siteName)
      .replace(/Hemora/g, siteName);
  }

}

function initNavigation() {
  const currentPage = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.cs-nav-links a').forEach(link => {
    const href = link.getAttribute('href') || '';
    const linkPage = href.split('/').pop() || 'index.html';
    if (currentPage === linkPage || (currentPage === '' && linkPage === 'index.html')) {
      link.classList.add('active');
    }
  });
}

function initSearchSuggestions() {
  const searchInputs = document.querySelectorAll('.cs-search-input');
  const suggestionContainers = {};

  searchInputs.forEach(input => {
    const containerId = input.id === 'search-page-input' ? 'search-page-suggestions' : 'nav-search-suggestions';
    const container = document.getElementById(containerId);
    if (!container) return;

    suggestionContainers[input.id] = container;
    const debouncedFetch = utils.debounce(async (query) => {
      if (query.length < (cfg.get('api.searchSuggestions.minimumCharacters') || 2)) {
        container.innerHTML = '';
        return;
      }
      try {
        const data = await api.getSearchSuggestions(query, cfg.get('api.searchSuggestions.perPage') || 10);
        renderSuggestions(container, data, input);
      } catch (err) {
        console.error('Search suggestions error:', err);
      }
    }, cfg.get('api.searchSuggestions.debounce') || 350);

    input.addEventListener('input', (e) => {
      const query = e.target.value.trim();
      debouncedFetch(query);
    });

    input.addEventListener('keydown', (e) => {
      const items = container.querySelectorAll('.cs-suggestion-item');
      const active = container.querySelector('.cs-suggestion-item.active');
      let index = Array.from(items).indexOf(active);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        index = Math.min(index + 1, items.length - 1);
        updateActiveSuggestion(items, index);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        index = Math.max(index - 1, 0);
        updateActiveSuggestion(items, index);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (active) {
          active.click();
        } else if (input.value.trim().length >= 2) {
          navigateToSearch(input.value.trim());
        }
      } else if (e.key === 'Escape') {
        container.innerHTML = '';
        input.blur();
      }
    });

    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2) {
        debouncedFetch(input.value.trim());
      }
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.cs-search-box')) {
      Object.values(suggestionContainers).forEach(c => {
        c.innerHTML = '';
        c.classList.remove('open');
      });
    }
  });
}

function updateActiveSuggestion(items, index) {
  items.forEach(item => item.classList.remove('active'));
  if (items[index]) {
    items[index].classList.add('active');
    items[index].scrollIntoView({ block: 'nearest' });
  }
}
function renderSuggestions(container, data, input) {
  const items = (data && data.data && data.data.items) || [];
  if (items.length === 0) {
    container.innerHTML = '';
    container.classList.remove('open');
    return;
  }

  container.innerHTML = items.map((item, index) => {
    const word = item.word || item.title || item.name || '';
    return `<div class="cs-suggestion-item" data-query="${escapeHtml(word)}" data-index="${index}">${escapeHtml(word)}</div>`;
  }).join('');
  container.classList.add('open');

  container.querySelectorAll('.cs-suggestion-item').forEach(el => {
    el.addEventListener('click', () => {
      const query = el.getAttribute('data-query');
      input.value = query;
      container.innerHTML = '';
      container.classList.remove('open');
      navigateToSearch(query);
    });
  });
}

function navigateToSearch(query) {
  if (!query || query.trim().length === 0) return;
  window.location.href = `search.html?q=${encodeURIComponent(query.trim())}`;
}

function initMobileMenu() {
  const btn = document.getElementById('mobile-menu-btn');
  const navLinks = document.getElementById('nav-links') || document.querySelector('.cs-nav-links');
  const nav = document.querySelector('.cs-nav');
  if (!btn || !navLinks) return;

  const setOpen = (open) => {
    navLinks.classList.toggle('mobile-open', open);
    btn.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };

  btn.type = 'button';
  btn.setAttribute('aria-controls', navLinks.id || 'nav-links');
  setOpen(false);
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(!navLinks.classList.contains('mobile-open'));
  });
  navLinks.querySelectorAll('a').forEach(link => link.addEventListener('click', () => setOpen(false)));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
  document.addEventListener('click', (event) => {
    if (nav && !nav.contains(event.target)) setOpen(false);
  });
}

function initWatchlistNav() {
  const btn = document.getElementById('watchlist-nav-btn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    window.location.href = 'watchlist.html';
  });
}

function initFooter() {
  const footerText = document.getElementById('footer-text');
  if (!footerText) return;
  const footerConfig = cfg.get('footer') || {};
  const siteName = cfg.get('site.name') || cfg.get('site.shortName') || 'Hemora';
  if (footerConfig.text) {
    footerText.textContent = footerConfig.text
      .replace(/\{siteName\}/g, siteName)
      .replace(/Hemora/g, siteName);
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showToast(message, type, duration) {
  components.toast(message, type, duration);
}

function formatDuration(seconds) {
  return utils.formatDuration(seconds);
}

function formatRating(rating) {
  return utils.formatRating(rating);
}

document.addEventListener('DOMContentLoaded', initApp);


function initSocialLinks() {
  const container = document.getElementById('footer-social');
  if (!container) return;
  const social = cfg.get('social') || {};
  const links = [
    ['telegram', 'Telegram', 'fa-telegram'],
    ['whatsapp', 'WhatsApp', 'fa-whatsapp'],
    ['youtube', 'YouTube', 'fa-youtube'],
    ['twitter', 'X', 'fa-x-twitter'],
    ['facebook', 'Facebook', 'fa-facebook-f'],
    ['instagram', 'Instagram', 'fa-instagram'],
    ['tiktok', 'TikTok', 'fa-tiktok']
  ];
  container.innerHTML = links.filter(([key]) => /^https:\/\//i.test(social[key] || '')).map(([key, label, icon]) =>
    '<a class="cs-social-link" href="' + escapeHtml(social[key]) + '" target="_blank" rel="noopener noreferrer" aria-label="' + label + '"><i class="fab ' + icon + '"></i><span>' + label + '</span></a>'
  ).join('');
}
