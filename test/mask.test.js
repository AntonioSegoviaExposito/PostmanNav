import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSecretKey, maskText, maskUrl, maskValue, masker } from '../src/mask.js';
import { readSections } from '../src/inspect.js';

test('maskValue keeps the last 4 characters of long values and hides short ones', () => {
  assert.equal(maskValue('abcdefgh12345678'), '****5678');
  assert.equal(maskValue('hunter2'), '****');
  assert.equal(maskValue(''), '');
});

test('{{variable}} references are not masked', () => {
  assert.equal(maskValue('{{accessToken}}'), '{{accessToken}}');
  assert.equal(masker().header('Authorization', 'Bearer {{accessToken}}'), 'Bearer {{accessToken}}');
});

test('isSecretKey flags credential-like names only', () => {
  for (const k of ['Authorization', 'X-API-Key', 'api_key', 'access_token', 'clientSecret', 'password', 'Cookie', 'x-auth-token']) assert.ok(isSecretKey(k), k);
  for (const k of ['Content-Type', 'Accept', 'author', 'page', 'limit', 'baseUrl']) assert.ok(!isSecretKey(k), k);
});

test('Authorization keeps its scheme readable', () => {
  assert.equal(masker().header('Authorization', 'Bearer abcdefgh12345678'), 'Bearer ****5678');
  assert.equal(masker().header('Content-Type', 'application/json'), 'application/json');
});

test('cookies keep names and mask values', () => {
  assert.equal(masker().cookie('sid=abcdefgh12345678; theme=dark'), 'sid=****5678; theme=****');
});

test('maskText masks secret-looking pairs, calls, bearer tokens and JWTs', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk';
  const out = maskText([
    '{"user":"bob","password":"hunter2hunter2"}',
    `const token = 'abcdefgh12345678';`,
    `pm.environment.set("api_key", "zzzzzzzz99999999");`,
    'Authorization: Bearer qqqqqqqqqqqq4321',
    jwt,
  ].join('\n'));
  assert.match(out, /"user":"bob"/);
  assert.match(out, /"password":"\*\*\*\*ter2"/);
  assert.match(out, /token = '\*\*\*\*5678'/);
  assert.match(out, /set\("api_key", "\*\*\*\*9999"\)/);
  assert.match(out, /Bearer \*\*\*\*4321/);
  assert.ok(!out.includes(jwt));
});

test('maskUrl masks secret query parameters and embedded passwords', () => {
  assert.equal(maskUrl('https://a.test/x?page=2&api_key=abcdefgh12345678'), 'https://a.test/x?page=2&api_key=****5678');
  assert.equal(maskUrl('https://bob:s3cretpassword@a.test/x'), 'https://bob:****word@a.test/x');
});

const node = {
  request: {
    method: 'POST',
    url: { raw: 'https://a.test/x', query: [{ key: 'token', value: 'abcdefgh12345678' }, { key: 'page', value: '2' }] },
    auth: { type: 'apikey', apikey: [{ key: 'key', value: 'X-Key' }, { key: 'value', value: 'abcdefgh12345678' }, { key: 'in', value: 'header' }] },
    header: [{ key: 'Authorization', value: 'Basic dXNlcjpwYXNzd29yZA==' }, { key: 'Cookie', value: 'sid=abcdefgh12345678' }, { key: 'Accept', value: '*/*' }],
    body: { mode: 'urlencoded', urlencoded: [{ key: 'password', value: 'hunter2hunter2' }, { key: 'name', value: 'bob' }] },
  },
};
const col = { variable: [{ key: 'baseUrl', value: 'https://a.test' }, { key: 'clientSecret', value: 'abcdefgh12345678' }, { key: 'plain', type: 'secret', value: 'abcdefgh87654321' }] };
const all = ['auth', 'headers', 'cookies', 'params', 'body', 'variables'];

test('readSections masks every section by default', () => {
  const out = readSections(node, col, all);
  for (const secret of ['abcdefgh12345678', 'dXNlcjpwYXNzd29yZA', 'hunter2hunter2', 'abcdefgh87654321']) assert.ok(!out.includes(secret), secret);
  for (const kept of ['X-Key', 'header', 'Accept: */*', 'page = 2', 'name = bob', 'baseUrl = https://a.test']) assert.ok(out.includes(kept), kept);
  assert.match(out, /value: \*\*\*\*5678/);
  assert.match(out, /Authorization: Basic \*\*\*\*ZA==/);
  assert.match(out, /clientSecret = \*\*\*\*5678/);
  assert.match(out, /plain = \*\*\*\*4321/);
});

test('readSections with reveal returns the real values', () => {
  const out = readSections(node, col, all, { reveal: true });
  for (const secret of ['abcdefgh12345678', 'Basic dXNlcjpwYXNzd29yZA==', 'hunter2hunter2', 'abcdefgh87654321']) assert.ok(out.includes(secret), secret);
});

test('maskText stays linear on long unbroken runs', () => {
  const start = performance.now();
  maskText('a'.repeat(2_000_000));
  maskText('"' + 'k'.repeat(200_000) + '\n');
  assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`);
});
