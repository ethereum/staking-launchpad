// Run with: yarn test:functions (Node's built-in test runner)
// eslint-disable-next-line import/no-unresolved
const test = require('node:test');
const assert = require('assert').strict;

// Stub axios before the handler module loads it.
const calls = [];
let responses = [];
const axiosPath = require.resolve('axios');
require.cache[axiosPath] = {
  id: axiosPath,
  filename: axiosPath,
  loaded: true,
  exports: {
    get: async (url, config) => {
      calls.push({ url, config });
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  },
};

const { handler, cacheHeadersFor } = require('../functions/beaconchain-api');

const httpError = (status, headers = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, headers },
  });

const ok = data => ({ status: 200, data: { status: 'OK', data } });

const invoke = (apiPath, extra = {}) =>
  handler({
    queryStringParameters: {
      path: apiPath,
      url: 'https://hoodi.beaconcha.in',
      ...extra,
    },
  });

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
  assert.match(cdn('validator/0xa,0xb/deposits'), /s-maxage=60$/);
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
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Netlify-CDN-Cache-Control'], /s-maxage=120/);
  assert.deepEqual(JSON.parse(res.body), { status: 'OK', data: { epoch: 1 } });
});

test('200 with non-OK body is not cached', async () => {
  responses = [{ status: 200, data: { status: 'ERROR: bad', data: null } }];
  const res = await invoke('epoch/latest');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['Netlify-CDN-Cache-Control'], undefined);
});

test('errors are not cached', async () => {
  responses = [httpError(401)];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.statusCode, 401);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(calls.length, 1);
});

test('retries once on 429, honoring a short Retry-After', async () => {
  responses = [httpError(429, { 'retry-after': '0' }), ok([])];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 2);
});

test('gives up after a second 429', async () => {
  responses = [
    httpError(429, { 'retry-after': '0' }),
    httpError(429, { 'retry-after': '0' }),
  ];
  const res = await invoke('validator/eth1/0xabc');
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(calls.length, 2);
});

test('forwards extra query params and keeps host allowlist', async () => {
  responses = [ok([])];
  await invoke('validator/withdrawalCredentials/0xabc', { limit: '200' });
  assert.equal(
    calls[0].url,
    'https://hoodi.beaconcha.in/api/v1/validator/withdrawalCredentials/0xabc?limit=200'
  );
  const blocked = await handler({
    queryStringParameters: {
      path: 'epoch/latest',
      url: 'https://evil.example',
    },
  });
  assert.equal(blocked.statusCode, 403);
  assert.equal(calls.length, 1);
});
