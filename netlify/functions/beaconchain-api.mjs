// Proxies beaconcha.in v1 API calls so the API key stays server-side.
// Uses the Netlify Functions API (ES module default export); Lambda
// compatibility mode (exports.handler) is deprecated by Netlify.

// The API key is attached to every request, so only forward to beaconcha.in or the configured explorer.
const isAllowedHost = target => {
  if (target.protocol !== 'https:') return false;
  if (/^[a-z0-9-]+\.beaconcha\.in$/.test(target.hostname)) return true;
  const custom = process.env.REACT_APP_BEACONCHAIN_URL;
  return !!custom && new URL(custom).host === target.host;
};

// CDN cache policy per upstream path. Responses are cached on Netlify's CDN
// (keyed on the full URL, including the query string) so repeat requests
// don't count against the beaconcha.in rate limit. Validator lookups use a
// short TTL and no stale-while-revalidate, so "Fetch latest" stays fresh.
const CACHE_RULES = [
  { pattern: /^ethstore\/latest$/, maxAge: 3600, swr: 3600 },
  { pattern: /^epoch\/latest$/, maxAge: 120, swr: 240 },
  { pattern: /^validator\/(eth1|withdrawalCredentials)\/[^/]+$/, maxAge: 60 },
  { pattern: /^validator\/[^/]+\/deposits$/, maxAge: 60 },
  { pattern: /^validator\/[^/]+$/, maxAge: 12 },
];

const NO_STORE = { 'Cache-Control': 'no-store' };

export const cacheHeadersFor = path => {
  const rule = CACHE_RULES.find(r => r.pattern.test(path));
  if (!rule) return NO_STORE;
  const swr = rule.swr ? `, stale-while-revalidate=${rule.swr}` : '';
  return {
    // Browsers always revalidate; only the CDN holds the response.
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Netlify-CDN-Cache-Control': `public, durable, s-maxage=${rule.maxAge}${swr}`,
  };
};

const MAX_RETRY_DELAY_MS = 2000;

const retryDelayMs = response => {
  const seconds = Number(response.headers.get('retry-after'));
  if (response.headers.has('retry-after') && Number.isFinite(seconds)) {
    return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_DELAY_MS);
  }
  return 1000;
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Retries once on 429, since the plan allows only a few requests per second.
const fetchWithRetry = async (url, init) => {
  const response = await fetch(url, init);
  if (response.status !== 429) return response;
  await sleep(retryDelayMs(response));
  return fetch(url, init);
};

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

export default async req => {
  // Get the API path and base URL from query parameters
  const params = new URL(req.url).searchParams;
  const path = params.get('path');
  const url = params.get('url');

  if (!path) {
    return json(400, { error: 'Missing path parameter' }, NO_STORE);
  }

  if (!url) {
    return json(400, { error: 'Missing url parameter' }, NO_STORE);
  }

  let requestUrl;
  try {
    requestUrl = new URL(`/api/v1/${path}`, url);
  } catch {
    return json(400, { error: 'Invalid url parameter' }, NO_STORE);
  }

  if (
    !isAllowedHost(requestUrl) ||
    !requestUrl.pathname.startsWith('/api/v1/')
  ) {
    return json(403, { error: 'url not allowed' }, NO_STORE);
  }

  params.forEach((value, key) => {
    if (key !== 'path' && key !== 'url') {
      requestUrl.searchParams.set(key, value);
    }
  });

  const apiKey = process.env.BEACONCHAIN_API_KEY || '';

  let response;
  try {
    response = await fetchWithRetry(requestUrl.toString(), {
      ...(apiKey && { headers: { Authorization: `Bearer ${apiKey}` } }),
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Beaconchain API error:', error.message);
    return json(
      500,
      { error: 'Failed to fetch from Beaconchain API', message: error.message },
      NO_STORE
    );
  }

  if (!response.ok) {
    // eslint-disable-next-line no-console
    console.error('Beaconchain API error: status', response.status);
    return json(
      response.status,
      {
        error: 'Failed to fetch from Beaconchain API',
        message: `Request failed with status code ${response.status}`,
      },
      NO_STORE
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return json(
      502,
      {
        error: 'Failed to fetch from Beaconchain API',
        message: 'Invalid JSON from upstream',
      },
      NO_STORE
    );
  }

  return json(
    response.status,
    data,
    response.status === 200 && data?.status === 'OK'
      ? cacheHeadersFor(path)
      : NO_STORE
  );
};
