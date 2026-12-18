var cfg = window.CineMind && window.CineMind.config;

var cache = new Map();
var inflight = new Map();
var CACHE_TTL = 10 * 60 * 1000;        // fresh: use without asking the server
var MAX_STALE = 24 * 60 * 60 * 1000;   // stale: show at once, refresh in the background
var STORE_PREFIX = 'hemora_api_';

function buildUrl(endpoint, params) {
  const url = new URL('/api/catalog', window.location.origin);
  url.searchParams.set('endpoint', String(endpoint || '').split('/').filter(Boolean).join(''));
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
  }
  return url.toString();
}

function getEntry(url) {
  const memoryEntry = cache.get(url);
  if (memoryEntry) return memoryEntry;
  try {
    const stored = JSON.parse(localStorage.getItem(STORE_PREFIX + url) || 'null');
    if (stored && stored.data) { cache.set(url, stored); return stored; }
  } catch {}
  return null;
}

function evictOldest() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORE_PREFIX)) {
        let savedAt = 0;
        try { savedAt = JSON.parse(localStorage.getItem(key)).savedAt || 0; } catch {}
        keys.push([key, savedAt]);
      }
    }
    keys.sort((a, b) => a[1] - b[1]).slice(0, Math.max(5, Math.ceil(keys.length / 3))).forEach(([key]) => localStorage.removeItem(key));
  } catch {}
}

function setCache(url, data) {
  const entry = { data, expiry: Date.now() + CACHE_TTL, savedAt: Date.now() };
  cache.set(url, entry);
  const key = STORE_PREFIX + url;
  try { localStorage.setItem(key, JSON.stringify(entry)); }
  catch { evictOldest(); try { localStorage.setItem(key, JSON.stringify(entry)); } catch {} }
}

async function fetchJson(url, signal) {
  const response = await fetch(url, { method: 'GET', headers: { 'Accept': 'application/json' }, signal });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : { status: true, data: {} };
  } catch {
    throw new Error('We could not reach the movie service. Please try again in a moment.');
  }
  if (!response.ok || data?.status === false) {
    const message = data?.message || data?.error || response.statusText || 'Request failed';
    if (response.status === 429) throw new Error('Hemora is very busy right now. Please try again in a little while.');
    if (response.status >= 500) throw new Error('The movie service is having a problem. Please try again shortly.');
    throw new Error(`HTTP ${response.status}: ${message}`);
  }
  return data;
}

// One network call per URL at a time; a prefetch and the page share the same call.
function load(url, cacheResult) {
  if (inflight.has(url)) return inflight.get(url);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  const promise = fetchJson(url, controller.signal)
    .then(data => { if (cacheResult) setCache(url, data); return data; })
    .finally(() => { clearTimeout(timeout); inflight.delete(url); });
  inflight.set(url, promise);
  return promise;
}

async function request(endpoint, params, options) {
  let url = buildUrl(endpoint, params);
  const fresh = options && options.fresh === true;
  if (fresh) {
    url += `&_hemora_ts=${Date.now()}`;
    try { return await load(url, false); }
    catch (err) {
      if (err.name === 'AbortError') throw new Error('Request timed out. Please try again.');
      throw err;
    }
  }

  const entry = getEntry(url);
  const age = entry ? Date.now() - entry.savedAt : Infinity;
  if (entry && Date.now() <= entry.expiry) return entry.data;
  if (entry && age < MAX_STALE) {
    load(url, true).catch(() => {});   // refresh quietly for next time
    return entry.data;
  }
  try {
    return await load(url, true);
  } catch (err) {
    if (entry) return entry.data;       // offline or server down: old data beats an error
    if (err.name === 'AbortError') throw new Error('Request timed out. Please try again.');
    throw err;
  }
}

// Warm the cache before the person taps (used on hover/touch).
var warmed = new Set();
function prefetchTitle(subjectId) {
  if (!subjectId || warmed.has(subjectId) || navigator.onLine === false) return;
  const conn = navigator.connection;
  if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''))) return;
  warmed.add(subjectId);
  request('item-details', { subjectId }).catch(() => warmed.delete(subjectId));
  const cfgRec = cfg && cfg.get('api.recommendations') || {};
  request('recommendations', { subjectId, page: cfgRec.page || 1, perPage: cfgRec.perPage || 24 }).catch(() => {});
}

function getHomepage() { return request('homepage'); }

function searchMovies(query, page, perPage, subjectType) {
  const cfgSearch = cfg && cfg.get('api.search') || {};
  return request('search', {
    query: query || '',
    subjectType: subjectType || cfgSearch.subjectType || 'ALL',
    page: page || cfgSearch.page || 1,
    perPage: perPage || cfgSearch.perPage || 24
  });
}

function getSearchSuggestions(query, perPage) {
  const cfgSugg = cfg && cfg.get('api.searchSuggestions') || {};
  return request('search-suggestion', {
    query: query || '',
    per_page: perPage || cfgSugg.perPage || 10
  });
}

function getPopularSearches() { return request('popular-searches'); }
function getHotMoviesSeries() { return request('hot-movies-series'); }

function getTrending(page, perPage) {
  const cfgTrend = cfg && cfg.get('api.trending') || {};
  return request('trending', {
    page: page != null ? page : cfgTrend.page ?? 0,
    perPage: perPage || cfgTrend.perPage || 18
  });
}

function getDetails(subjectId) {
  if (!subjectId) throw new Error('subjectId is required');
  return request('item-details', { subjectId });
}

function getDetailsFresh(subjectId) {
  if (!subjectId) throw new Error('subjectId is required');
  return request('item-details', { subjectId });
}

function getRecommendations(subjectId, page, perPage) {
  const cfgRec = cfg && cfg.get('api.recommendations') || {};
  if (!subjectId) throw new Error('subjectId is required');
  return request('recommendations', {
    subjectId,
    page: page || cfgRec.page || 1,
    perPage: perPage || cfgRec.perPage || 24
  });
}

function getMedia(subjectId, detailPath, season, episode) {
  if (!subjectId) throw new Error('subjectId is required');
  if (!detailPath) throw new Error('detailPath is required');
  const params = { subjectId, detailPath };
  if (season !== undefined && season !== null && season !== '') params.season = season;
  if (episode !== undefined && episode !== null && episode !== '') params.episode = episode;
  return request('media', params, { fresh: true });
}

function buildMediaUrl(subjectId, detailPath, season, episode) {
  return buildUrl('media', {
    subjectId,
    detailPath,
    ...(season !== undefined && season !== null && season !== '' ? { season } : {}),
    ...(episode !== undefined && episode !== null && episode !== '' ? { episode } : {})
  });
}

function clearCache() { cache.clear(); }

window.CineMind = window.CineMind || {};
window.CineMind.api = {
  apiBase: function () { return '/api/catalog'; },
  apiKey: function () { return ''; },
  buildUrl,
  request,
  getHomepage,
  searchMovies,
  getSearchSuggestions,
  getPopularSearches,
  getHotMoviesSeries,
  getTrending,
  getDetails,
  getDetailsFresh,
  getRecommendations,
  getMedia,
  buildMediaUrl,
  prefetchTitle,
  clearCache
};
