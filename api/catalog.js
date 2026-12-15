// Runs on Vercel's Edge network: no cold start, and the CDN can cache the answers.
export const config = { runtime: 'edge' };

const ALLOWED_ENDPOINTS = new Set([
  'homepage',
  'search',
  'search-suggestion',
  'popular-searches',
  'hot-movies-series',
  'trending',
  'item-details',
  'recommendations',
  'media'
]);

const ALLOWED_PARAMS = new Set([
  'query', 'subjectType', 'page', 'perPage', 'per_page',
  'subjectId', 'detailPath', 'season', 'episode'
]);

// Seconds the CDN may reuse an answer. `media` holds signed video links that
// expire, so it is never cached.
const CDN_SECONDS = {
  homepage: 300,
  'hot-movies-series': 300,
  trending: 300,
  'popular-searches': 900,
  search: 300,
  'search-suggestion': 300,
  'item-details': 1800,
  recommendations: 1800
};

function json(payload, status, cacheControl) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl || 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export default async function handler(request) {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { Allow: 'GET', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  const apiKey = process.env.ZSTLAB_API_KEY;
  if (!apiKey) return json({ error: 'Movie service is not configured yet.' }, 503);

  const requestUrl = new URL(request.url);
  const endpoint = String(requestUrl.searchParams.get('endpoint') || '');
  if (!ALLOWED_ENDPOINTS.has(endpoint)) return json({ error: 'Unsupported API endpoint.' }, 400);

  const configuredBaseUrl = process.env.ZSTLAB_API_BASE_URL || 'https://zstlab.cyou/api';
  const baseUrl = configuredBaseUrl.endsWith('/') ? configuredBaseUrl.slice(0, -1) : configuredBaseUrl;
  const upstreamUrl = new URL(baseUrl + '/' + endpoint);
  for (const [key, value] of requestUrl.searchParams) {
    if (key === 'endpoint' || key.startsWith('_') || !ALLOWED_PARAMS.has(key)) continue;
    if (String(value).length <= 2000) upstreamUrl.searchParams.set(key, String(value));
  }

  try {
    const upstream = await fetch(upstreamUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', 'x-api-key': apiKey },
      signal: AbortSignal.timeout(18000)
    });
    const body = await upstream.text();

    const seconds = CDN_SECONDS[endpoint];
    // Only good answers are cached, so an error is never served again to others.
    const cacheControl = upstream.ok && seconds
      ? `public, max-age=60, s-maxage=${seconds}, stale-while-revalidate=${seconds * 6}`
      : 'no-store';

    return new Response(body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch (error) {
    console.error('ZSTLab API request failed:', error);
    return json({ error: 'The movie service is temporarily unavailable.' }, 502);
  }
}
