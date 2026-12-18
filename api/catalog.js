// Hemora catalog adapter: existing frontend contract backed by ShowBox H5 API.
// Mobile BFF is intentionally not proxied: the provider reports a regional
// restriction for this deployment region. Use only provider-supported access.
export const config = { runtime: 'edge' };

const H5 = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const WEB_HOST = process.env.MOVIEBOX_HOST || 'moviebox.ph';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function json(payload, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function queryString(values = {}) {
  const p = new URLSearchParams({ host: WEB_HOST });
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  return p.toString();
}

function headers(extra = {}) {
  return {
    'User-Agent': UA,
    'Accept': 'application/json',
    'Referer': `https://${WEB_HOST}/`,
    'Origin': `https://${WEB_HOST}`,
    'X-Request-Lang': 'en',
    'X-Client-Info': JSON.stringify({ timezone: 'Africa/Lagos' }),
    ...extra
  };
}

async function h5Get(path, params = {}, extraHeaders = {}) {
  const response = await fetch(`${H5}${path}?${queryString(params)}`, {
    headers: headers(extraHeaders),
    signal: AbortSignal.timeout(18000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { throw new Error(`ShowBox returned non-JSON for ${path} (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(data?.message || data?.error || `ShowBox HTTP ${response.status}`);
  return { data, response };
}

async function h5Post(path, body, token) {
  const extra = { 'Content-Type': 'application/json' };
  if (token) {
    extra.Authorization = `Bearer ${token}`;
    extra.Cookie = `token=${token}`;
  }
  const response = await fetch(`${H5}${path}?${queryString()}`, {
    method: 'POST',
    headers: headers(extra),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(18000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { throw new Error(`ShowBox returned non-JSON for ${path} (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(data?.message || data?.error || `ShowBox HTTP ${response.status}`);
  return data;
}

async function h5SearchToken() {
  const { response } = await h5Get('/home');
  const value = response.headers.get('x-user');
  if (!value) return null;
  try { return JSON.parse(value).token || null; } catch { return null; }
}

function subjectType(value) {
  if (value === 'SERIES') return 2;
  if (value === 'MOVIE') return 1;
  return 0;
}

export default async function handler(request) {
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  const u = new URL(request.url);
  const endpoint = u.searchParams.get('endpoint') || '';
  const p = Object.fromEntries(u.searchParams.entries());
  const page = Math.max(1, Number(p.page || 1));
  const perPage = Math.min(60, Math.max(1, Number(p.perPage || p.per_page || 24)));
  const subjectId = p.subjectId;

  try {
    let result;
    let cache = 'no-store';

    switch (endpoint) {
      case 'homepage': {
        const [home, trending] = await Promise.all([
          h5Get('/home'),
          h5Get('/subject/trending').catch(() => ({ data: { data: {} } }))
        ]);
        const hd = home.data?.data || {};
        const td = trending.data?.data || {};
        const operatingList = hd.operatingList || [];
        const bannerSection = operatingList.find(x => x.banner?.items?.length);
        result = { status: true, data: {
          ...hd,
          banner: bannerSection?.banner || { items: [] },
          trending: { subjectList: td.subjectList || [] },
          hotMoviesSeries: { movie: [], series: [] }
        }};
        cache = 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800';
        break;
      }
      case 'hot-movies-series': {
        const r = await h5Get('/subject/trending');
        const items = r.data?.data?.subjectList || [];
        result = { status: true, data: { movie: items.filter(x => Number(x.subjectType) === 1), series: items.filter(x => Number(x.subjectType) === 2), tv: items.filter(x => Number(x.subjectType) === 2) }};
        cache = 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800';
        break;
      }
      case 'trending': {
        const r = await h5Get('/subject/trending', { page, perPage });
        result = r.data;
        cache = 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800';
        break;
      }
      case 'search': {
        const keyword = p.query || '';
        if (!keyword.trim()) return json({ status: true, data: { items: [], pager: { totalCount: 0 } } });
        const token = await h5SearchToken();
        result = await h5Post('/subject/search', { keyword, page, perPage }, token);
        break;
      }
      case 'search-suggestion': {
        const keyword = p.query || '';
        if (!keyword.trim()) return json({ status: true, data: { suggestions: [] } });
        result = await h5Post('/subject/search-suggest', { keyword });
        break;
      }
      case 'popular-searches':
        result = { status: true, data: { everyoneSearch: [] } };
        break;
      case 'item-details': {
        if (!subjectId) return json({ error: 'subjectId is required' }, 400);
        const r = await h5Get('/detail', { subjectId });
        const d = r.data?.data || {};
        result = { status: true, data: { ...d, subject: d.subject || {}, seasons: d.resource?.seasons || d.seasons || [] } };
        cache = 'public, max-age=60, s-maxage=900, stale-while-revalidate=3600';
        break;
      }
      case 'recommendations': {
        if (!subjectId) return json({ error: 'subjectId is required' }, 400);
        const r = await h5Get('/subject/recommend', { subjectId, page, perPage });
        const d = r.data?.data || {};
        result = { status: true, data: { ...d, items: d.movieItems || d.items || [] } };
        cache = 'public, max-age=60, s-maxage=900, stale-while-revalidate=3600';
        break;
      }
      case 'media': {
        if (!subjectId) return json({ error: 'subjectId is required' }, 400);
        const se = p.season || '0';
        const ep = p.episode || '0';
        const detailPath = p.detailPath || '';

        // The provider only hands out streams to requests that look like they
        // came from the title's own page, with a visitor session token.
        const token = await h5SearchToken().catch(() => null);
        const mediaHeaders = {};
        if (detailPath) {
          mediaHeaders.Referer = `https://${WEB_HOST}/movies/${encodeURIComponent(detailPath)}?id=${encodeURIComponent(subjectId)}`;
        }
        if (token) {
          mediaHeaders.Authorization = `Bearer ${token}`;
          mediaHeaders.Cookie = `token=${token}`;
        }
        const mediaParams = { subjectId, se, ep };
        if (detailPath) mediaParams.detailPath = detailPath;

        const [play, download, caption] = await Promise.all([
          h5Get('/subject/play', mediaParams, mediaHeaders).catch(e => ({ data: { data: {}, error: `play: ${e.message}` } })),
          h5Get('/subject/download', mediaParams, mediaHeaders).catch(e => ({ data: { data: {}, error: `download: ${e.message}` } })),
          h5Get('/subject/caption', mediaParams, mediaHeaders).catch(e => ({ data: { data: {}, error: `caption: ${e.message}` } }))
        ]);
        const upstreamErrors = [play, download, caption].map(x => x.data?.error).filter(Boolean);
        if (!token) upstreamErrors.push('no visitor token from /home');
        result = { status: true, data: {
          ...(play.data?.data || {}),
          ...(download.data?.data || {}),
          captions: caption.data?.data?.captions || download.data?.data?.captions || [],
          streams: play.data?.data?.streams || [],
          hls: play.data?.data?.hls || [],
          dash: play.data?.data?.dash || [],
          downloads: download.data?.data?.downloads || [],
          _upstreamErrors: upstreamErrors
        }};
        break;
      }
      default:
        return json({ error: 'Unsupported API endpoint.' }, 400);
    }

    return json(result, 200, cache);
  } catch (error) {
    console.error('ShowBox catalog request failed:', error);
    return json({ error: error?.message || 'ShowBox movie service is temporarily unavailable.' }, 502);
  }
}
