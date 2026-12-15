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

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.ZSTLAB_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'Movie service is not configured yet.' });
  }

  const endpoint = String(req.query.endpoint || '');
  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    return res.status(400).json({ error: 'Unsupported API endpoint.' });
  }

  const configuredBaseUrl = process.env.ZSTLAB_API_BASE_URL || 'https://zstlab.cyou/api';
  const baseUrl = configuredBaseUrl.endsWith('/') ? configuredBaseUrl.slice(0, -1) : configuredBaseUrl;
  const upstreamUrl = new URL(baseUrl + '/' + endpoint);
  for (const [key, rawValue] of Object.entries(req.query)) {
    if (key === 'endpoint' || key.startsWith('_') || !ALLOWED_PARAMS.has(key)) continue;
    const value = Array.isArray(rawValue) ? rawValue[0] : rawValue;
    if (value !== undefined && value !== null && String(value).length <= 2000) {
      upstreamUrl.searchParams.set(key, String(value));
    }
  }

  try {
    const upstream = await fetch(upstreamUrl.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'x-api-key': apiKey
      },
      signal: AbortSignal.timeout(18000)
    });

    const body = await upstream.text();
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    return res.send(body);
  } catch (error) {
    console.error('ZSTLab API request failed:', error);
    return res.status(502).json({ error: 'The movie service is temporarily unavailable.' });
  }
}
