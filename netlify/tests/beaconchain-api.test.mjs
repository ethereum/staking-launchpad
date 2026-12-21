// Run with: yarn test:functions (Node's built-in test runner)
/* global globalThis */
// eslint-disable-next-line import/no-unresolved
import test from 'node:test';
import assert from 'assert';
import handler, { cacheHeadersFor } from '../functions/beaconchain-api.mjs';

const calls = [];
let responses = [];

globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  const next = responses.shift();
  if (next instanceof Error) throw next;
  return next;
};

const ok = data =>
  new Response(JSON.stringify({ status: 'OK', data }), { status: 200 });
const status = (code, headers = {}) =>
  new Response('{}', { status: code, headers });

const FUNCTION_URL =
  'https://example.netlify.app/.netlify/functions/beaconchain-api';

const invoke = (apiPath, extra = {}) => {
  const params = new URLSearchParams({
    path: apiPath,
    url: 'https://hoodi.beaconcha.in',
    ...extra,
  });
  return handler(new Request(`${FUNCTION_URL}?${params}`));
};

test.beforeEach(() => {
  calls.length = 0;
  responses = [];
});

test('cache policy per path', () => {
  const cdn = p => cacheHeadersFor(p)['Netlify-CDN-Cache-Control'];
  assert.match(cdn('ethstore/latest'), /s-maxage=3600/);
  assert.match(cdn('epoch/latest'), /s-maxage=120, stale-while-revalidate/);
  assert.match(cdn('validator/eth1/0xabc'), /s-maxage=60$/);
  assert.match(cdn('validator/withdrawalCredentials/0xabc'), /s-maxage=60$/);
  assert.equal(
    cacheHeadersFor('validator/0xa,0xb/deposits')['Cache-Control'],
    'no-store'
  );
  assert.match(cdn('validator/0xa,0xb'), /s-maxage=12$/);
  assert.match(cdn('validator/123'), /durable/);
  assert.equal(cacheHeadersFor('something/else')['Cache-Control'], 'no-store');
  assert.equal(
    cacheHeadersFor('epoch/latest')['Cache-Control'],
    'public, max-age=0, must-revalidate'
  );
});

test('successful response carries CDN cache headers', async () => {
  responses = [ok({ epoch: 1 })];
  const res = await invoke('epoch/latest');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Netlify-CDN-Cache-Control'), /s-maxage=120/);
  assert.deepEqual(await res.json(), { status: 'OK', data: { epoch: 1 } });
});

test('200 with non-OK body is not cached', async () => {
  responses = [
    new Response(JSON.stringify({ status: 'ERROR: bad', data: null }), {
      status: 200,
    }),
  ];
  const res = await invoke('epoch/latest');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Netlify-CDN-Cache-Control'), null);
});

test('upstream errors pass through and are not cached', async () => {
  responses = [status(401)];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(calls.length, 1);
});

test('network failure returns 500', async () => {
  responses = [new Error('connect ECONNREFUSED')];
  const res = await invoke('epoch/latest');
  assert.equal(res.status, 500);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

test('retries once on 429, honoring a short Retry-After', async () => {
  responses = [status(429, { 'retry-after': '0' }), ok([])];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

test('gives up after a second 429', async () => {
  responses = [
    status(429, { 'retry-after': '0' }),
    status(429, { 'retry-after': '0' }),
  ];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(calls.length, 2);
});

test('sends the API key as a bearer token', async () => {
  process.env.BEACONCHAIN_API_KEY = 'test-key';
  try {
    responses = [ok([])];
    await invoke('epoch/latest');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key');
  } finally {
    delete process.env.BEACONCHAIN_API_KEY;
  }
});

test('forwards extra query params and keeps host allowlist', async () => {
  responses = [ok([])];
  await invoke('validator/withdrawalCredentials/0xabc', { limit: '200' });
  assert.equal(
    calls[0].url,
    'https://hoodi.beaconcha.in/api/v1/validator/withdrawalCredentials/0xabc?limit=200'
  );
  const blocked = [
    { url: 'https://evil.example' },
    { url: 'http://hoodi.beaconcha.in' },
    { url: 'https://beaconcha.in.evil.com' },
    { path: '../../admin' },
  ];
  // eslint-disable-next-line no-restricted-syntax
  for (const extra of blocked) {
    // eslint-disable-next-line no-await-in-loop
    const res = await invoke(extra.path || 'epoch/latest', extra);
    assert.equal(res.status, 403, JSON.stringify(extra));
  }
  assert.equal(calls.length, 1);
});

test('missing parameters return 400', async () => {
  const res = await handler(new Request(FUNCTION_URL));
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test('fetch errors never echo the error message (may contain the key)', async () => {
  responses = [new TypeError('Invalid header value: Bearer secret\nx')];
  const res = await invoke('epoch/latest');
  assert.equal(res.status, 500);
  const body = await res.text();
  assert.ok(!body.includes('secret'), body);
});

test('honors an HTTP-date Retry-After, capped at 2s', async () => {
  const date = new Date(Date.now() + 1500).toUTCString();
  responses = [status(429, { 'retry-after': date }), ok([])];
  const start = Date.now();
  const res = await invoke('validator/eth1/0xabc');
  const elapsed = Date.now() - start;
  assert.equal(res.status, 200);
  assert.ok(elapsed >= 400 && elapsed <= 2100, String(elapsed));
});

test('discards unread upstream bodies on errors', async () => {
  const res429 = status(429, { 'retry-after': '0' });
  const res500 = status(500);
  responses = [res429, res500];
  await invoke('validator/eth1/0xabc');
  // A cancelled body can no longer be read.
  await assert.rejects(res429.text());
  await assert.rejects(res500.text());
});

test('does not retry when Retry-After exceeds the cap', async () => {
  responses = [status(429, { 'retry-after': '30' }), ok([])];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.status, 429);
  assert.equal(calls.length, 1);
});

test('cache rule follows the normalized upstream path', async () => {
  responses = [ok([])];
  const res = await invoke('validator/x/%2E%2E/%2E%2E/epoch/latest');
  assert.equal(calls[0].url, 'https://hoodi.beaconcha.in/api/v1/epoch/latest');
  assert.match(res.headers.get('Netlify-CDN-Cache-Control'), /s-maxage=120/);
});

test('sends each upstream only its own key', async () => {
  process.env.REACT_APP_LAUNCHPAD_API_URL = 'https://launchpad-api.example';
  process.env.LAUNCHPAD_API_KEY = 'launchpad-key';
  process.env.BEACONCHAIN_API_KEY = 'beaconchain-key';
  try {
    responses = [ok([]), ok([])];
    await invoke('epoch/latest', { url: 'https://launchpad-api.example' });
    await invoke('epoch/latest');
    assert.equal(
      calls[0].url,
      'https://launchpad-api.example/api/v1/epoch/latest'
    );
    assert.equal(calls[0].init.headers.Authorization, 'Bearer launchpad-key');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer beaconchain-key');
  } finally {
    delete process.env.REACT_APP_LAUNCHPAD_API_URL;
    delete process.env.LAUNCHPAD_API_KEY;
    delete process.env.BEACONCHAIN_API_KEY;
  }
});
