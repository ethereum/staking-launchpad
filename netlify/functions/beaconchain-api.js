const axios = require('axios');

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

const cacheHeadersFor = path => {
  const rule = CACHE_RULES.find(r => r.pattern.test(path));
  if (!rule) return { 'Cache-Control': 'no-store' };
  const swr = rule.swr ? `, stale-while-revalidate=${rule.swr}` : '';
  return {
    // Browsers always revalidate; only the CDN holds the response.
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Netlify-CDN-Cache-Control': `public, durable, s-maxage=${rule.maxAge}${swr}`,
  };
};

const MAX_RETRY_DELAY_MS = 2000;

const retryDelayMs = error => {
  const seconds = Number(error.response?.headers?.['retry-after']);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
  }
  return 1000;
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Retries once on 429, since the plan allows only a few requests per second.
const fetchWithRetry = async (url, config) => {
  try {
    return await axios.get(url, config);
  } catch (error) {
    if (error.response?.status !== 429) throw error;
    await sleep(retryDelayMs(error));
    return axios.get(url, config);
  }
};

exports.handler = async function(event) {
  // Get the API path and base URL from query parameters
  const { path, url, ...otherParams } = event.queryStringParameters || {};

  if (!path) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Missing path parameter' }),
    };
  }

  if (!url) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Missing url parameter' }),
    };
  }

  let requestUrl;
  try {
    requestUrl = new URL(`/api/v1/${path}`, url);
  } catch {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Invalid url parameter' }),
    };
  }

  if (
    !isAllowedHost(requestUrl) ||
    !requestUrl.pathname.startsWith('/api/v1/')
  ) {
    return {
      statusCode: 403,
      body: JSON.stringify({ error: 'url not allowed' }),
    };
  }

  const apiKey = process.env.BEACONCHAIN_API_KEY || '';

  Object.entries(otherParams).forEach(([key, value]) => {
    requestUrl.searchParams.set(key, value);
  });

  try {
    const response = await fetchWithRetry(requestUrl.toString(), {
      ...(apiKey && { headers: { Authorization: `Bearer ${apiKey}` } }),
    });

    return {
      statusCode: response.status,
      headers: {
        'Content-Type': 'application/json',
        ...(response.status === 200 && response.data?.status === 'OK'
          ? cacheHeadersFor(path)
          : { 'Cache-Control': 'no-store' }),
      },
      body: JSON.stringify(response.data),
    };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Beaconchain API error:', error.message);

    return {
      statusCode: error.response?.status || 500,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify({
        error: 'Failed to fetch from Beaconchain API',
        message: error.message,
      }),
    };
  }
};

exports.cacheHeadersFor = cacheHeadersFor;
