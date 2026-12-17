// ShowBox / MovieBox API — Vercel serverless integration.
const mobileHandler = require('../../lib/showbox-mobile');
// The upstream is called only from this server-side function.
const H5_BASE = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const WEB_HOST = process.env.MOVIEBOX_HOST || 'moviebox.ph';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function paramsFrom(url) {
  return Object.fromEntries(url.searchParams.entries());
}

async function upstream(path, query = {}, method = 'GET', body = null, extraHeaders = {}) {
  const target = new URL(H5_BASE + path);
  target.searchParams.set('host', WEB_HOST);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') target.searchParams.set(key, String(value));
  }
  const headers = {
    'User-Agent': UA,
    Accept: 'application/json',
    Referer: 'https://' + WEB_HOST + '/',
    Origin: 'https://' + WEB_HOST,
    'X-Request-Lang': 'en',
    'X-Client-Info': JSON.stringify({ timezone: 'Africa/Lagos' }),
    ...extraHeaders
  };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  const response = await fetch(target.toString(), {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = { raw }; }
  return { status: response.status, data, headers: response.headers };
}

function pick(source, keys) {
  const result = {};
  for (const key of keys) if (source[key] !== undefined) result[key] = source[key];
  return result;
}

async function h5Search(query) {
  const home = await upstream('/home');
  const rawUser = home.headers.get('x-user');
  let token = null;
  if (rawUser) {
    try {
      const parsed = JSON.parse(rawUser);
      token = parsed.token || null;
    } catch (_) {}
  }
  const headers = token ? { Authorization: 'Bearer ' + token, Cookie: 'token=' + token } : {};
  return upstream('/subject/search', {}, 'POST', {
    keyword: query.q || query.keyword,
    page: Number(query.page || 1),
    perPage: Number(query.perPage || 20)
  }, headers);
}

async function dispatch(path, query) {
  if (path === '/h5/home') return upstream('/home');
  if (path === '/h5/trending') return upstream('/subject/trending');
  if (path === '/h5/recommend') return upstream('/subject/recommend');
  if (path === '/h5/search') {
    if (!(query.q || query.keyword)) return { status: 400, data: { error: 'q required' } };
    return h5Search(query);
  }
  if (path === '/h5/suggest') {
    const keyword = query.q || query.keyword;
    if (!keyword) return { status: 400, data: { error: 'q required' } };
    return upstream('/subject/search-suggest', {}, 'POST', { keyword });
  }
  if (path === '/h5/filter') {
    return upstream('/subject/filter', {}, 'POST', {
      tabId: Number(query.tabId || 2),
      page: Number(query.page || 1),
      perPage: Number(query.perPage || 24),
      filter: {
        sort: query.sort || 'RECOMMEND',
        genre: query.genre || 'ALL',
        country: query.country || 'ALL',
        year: query.year || 'ALL',
        language: query.language || 'ALL'
      }
    });
  }

  let match;
  if ((match = path.match(/^\/h5\/detail\/([^/]+)$/))) {
    return upstream('/detail', { subjectId: decodeURIComponent(match[1]), ...pick(query, ['se', 'ep']) });
  }
  if ((match = path.match(/^\/h5\/play\/([^/]+)$/))) {
    return upstream('/subject/play', { subjectId: decodeURIComponent(match[1]), se: query.se || '0', ep: query.ep || '0' });
  }
  if ((match = path.match(/^\/h5\/download\/([^/]+)$/))) {
    return upstream('/subject/download', { subjectId: decodeURIComponent(match[1]), se: query.se || '0', ep: query.ep || '0' });
  }
  if ((match = path.match(/^\/h5\/caption\/([^/]+)$/))) {
    return upstream('/subject/caption', { subjectId: decodeURIComponent(match[1]), se: query.se || '0', ep: query.ep || '0' });
  }
  if ((match = path.match(/^\/h5\/staff\/([^/]+)\/subjects$/))) {
    return upstream('/staff/subject-list', {
      staffId: decodeURIComponent(match[1]), page: query.page || '1', perPage: query.perPage || '20'
    });
  }
  if ((match = path.match(/^\/h5\/staff\/([^/]+)\/related$/))) {
    return upstream('/staff/staff-related', { staffId: decodeURIComponent(match[1]) });
  }

  const sports = [
    ['/h5/sports/leagues', '/live/league-tab'],
    ['/h5/sports/aggregate', '/sport/aggregate-v2'],
    ['/h5/sports/highlights', '/sport/highlight-banner']
  ];
  for (const [route, endpoint] of sports) if (path === route) return upstream(endpoint);
  if (path === '/h5/sports/matches' || path === '/h5/sports/live') {
    const result = await upstream('/live/match-list-v5', {
      page: query.page || '1',
      perPage: query.perPage || (path.endsWith('/live') ? '50' : '30'),
      ...(query.leagueId ? { leagueId: query.leagueId } : {})
    });
    if (path.endsWith('/live') && result.data && result.data.code === 0) {
      const list = ((result.data.data && result.data.data.list) || []).filter(item => item.status === 'MatchIng');
      result.data = { code: 0, message: 'ok', data: { list, count: list.length } };
    }
    return result;
  }
  if (path === '/h5/sports/rankings') return upstream('/live/league-ranking-list', pick(query, ['leagueId']));
  if ((match = path.match(/^\/h5\/sports\/match\/([^/]+)(?:\/(stream|events|h2h|lineup|stats))?$/))) {
    const id = decodeURIComponent(match[1]);
    const suffix = match[2] || '';
    const endpoint = {
      stream: '/sport/detail-web',
      events: '/live/match-events',
      h2h: '/live/match-h2h',
      lineup: '/live/match-lineup',
      stats: '/live/match-stats'
    }[suffix] || '/sport/detail-web';
    const result = await upstream(endpoint, { matchId: id });
    if (suffix === 'stream' && result.data && result.data.code === 0) {
      const matchData = (result.data.data && result.data.data.match) || {};
      result.data = {
        code: 0,
        data: {
          matchId: matchData.id || id,
          status: matchData.status,
          playPath: matchData.playPath,
          playSource: matchData.playSource || [],
          replay: matchData.replay || [],
          highlights: matchData.highlights || [],
          team1: matchData.team1,
          team2: matchData.team2
        }
      };
    }
    return result;
  }
  return { status: 404, data: { error: 'ShowBox endpoint not found', path } };
}

module.exports = async function showboxHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.end();
  }
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(res, 405, { error: 'Method not allowed' });
  }

  try {
    const requestUrl = new URL(req.url || '/', 'https://' + (req.headers.host || 'localhost'));
    const path = requestUrl.pathname.replace(/^\/api\/showbox/, '').replace(/\/+$/, '') || '/';
    if (path === '/' || path === '/showbox') {
      return send(res, 200, {
        name: 'ShowBox / MovieBox H5 API',
        version: '1.0.0',
        routes: [
          '/h5/home', '/h5/trending', '/h5/recommend', '/h5/search?q=',
          '/h5/suggest?q=', '/h5/filter', '/h5/detail/:subjectId',
          '/h5/play/:subjectId?se=&ep=', '/h5/download/:subjectId?se=&ep=',
          '/h5/caption/:subjectId?se=&ep=', '/h5/staff/:id/subjects',
          '/h5/staff/:id/related', '/h5/sports/*'
        ]
      });
    }
    if (path === '/health') return send(res, 200, { ok: true, upstream: H5_BASE });
    if (path.startsWith('/mob/')) return mobileHandler(req, res, path, paramsFrom(requestUrl));
    const result = await dispatch(path, paramsFrom(requestUrl));
    return send(res, result.status, result.data);
  } catch (error) {
    console.error('[ShowBox API]', error);
    return send(res, 502, { error: 'ShowBox upstream request failed' });
  }
};
