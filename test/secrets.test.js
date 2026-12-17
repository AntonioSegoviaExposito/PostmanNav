import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cacheRoot } from '../src/sources.js';
import { fakePostman, removeDir, reply, startServer, tempDir, writeJson } from './helpers.js';

const collection = {
  info: { name: 'Orders', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [{ key: 'apiToken', value: 'abcdefgh12345678' }],
  item: [{
    name: 'Login',
    request: {
      method: 'POST',
      url: { raw: 'https://a.test/login?api_key=zzzzzzzz99999999' },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: 'abcdefgh12345678', type: 'string' }] },
      header: [{ key: 'Authorization', value: 'Bearer abcdefgh12345678' }, { key: 'Cookie', value: 'sid=abcdefgh12345678' }],
      body: { mode: 'raw', raw: '{"user":"bob","password":"hunter2hunter2"}' },
    },
  }],
};

test('the tool masks secrets by default and reveals them with reveal: true', async () => {
  const dir = await tempDir();
  const file = await writeJson(join(dir, 'orders.postman_collection.json'), collection);
  const server = await startServer();
  try {
    const sections = ['auth', 'headers', 'cookies', 'body', 'variables'];
    const masked = await server.call({ collection: file, path: '0', sections });
    assert.ok(!masked.isError, masked.text);
    for (const secret of ['abcdefgh12345678', 'hunter2hunter2', 'zzzzzzzz99999999']) assert.ok(!masked.text.includes(secret), secret);
    assert.match(masked.text, /Bearer \*\*\*\*5678/);
    assert.match(masked.text, /api_key=\*\*\*\*9999/); // address line

    const vars = await server.call({ collection: file, sections: ['variables'] });
    assert.match(vars.text, /apiToken = \*\*\*\*5678/);

    const revealed = await server.call({ collection: file, path: '0', sections, reveal: true });
    for (const secret of ['Bearer abcdefgh12345678', 'sid=abcdefgh12345678', 'hunter2hunter2', 'api_key=zzzzzzzz99999999']) assert.ok(revealed.text.includes(secret), secret);
  } finally {
    await server.close();
    await removeDir(dir);
  }
});

test('cacheRoot is a per-user folder, not the shared temp folder', () => {
  const home = join('home', 'ana');
  assert.equal(cacheRoot({}, 'linux', home), join(home, '.cache', 'postman-nav'));
  assert.equal(cacheRoot({ XDG_CACHE_HOME: join('x', 'cache') }, 'linux', home), join('x', 'cache', 'postman-nav'));
  assert.equal(cacheRoot({}, 'darwin', home), join(home, 'Library', 'Caches', 'postman-nav'));
  assert.equal(cacheRoot({ LOCALAPPDATA: join('c', 'Local') }, 'win32', home), join('c', 'Local', 'postman-nav'));
  assert.equal(cacheRoot({ POSTMAN_NAV_CACHE_DIR: 'somewhere' }, 'linux', home), join(process.cwd(), 'somewhere'));
});

test('account mirror is written under the cache dir with owner-only permissions', async () => {
  const cache = await tempDir();
  const api = await fakePostman((req, res) => {
    if (req.url === '/workspaces') return reply(res, { workspaces: [{ id: 'w1', name: 'Team' }] });
    if (req.url.startsWith('/collections?')) return reply(res, { collections: [{ uid: 'u1', name: 'Orders', updatedAt: '2025-01-02T03:04:05.000Z' }] });
    if (req.url === '/collections/u1') return reply(res, { collection });
    reply(res, {}, 404);
  });
  const server = await startServer({ POSTMAN_API_KEY: 'PMAK-test', POSTMAN_API_URL: api.url, POSTMAN_NAV_CACHE_DIR: cache });
  try {
    assert.ok(!(await server.call({})).isError);
    assert.ok(!(await server.call({ path: '0' })).isError);
    const [keyDir] = await readdir(cache);
    const ws = join(cache, keyDir, (await readdir(join(cache, keyDir)))[0]);
    const file = join(ws, (await readdir(ws)).find((n) => n.endsWith('.postman_collection.json')));
    if (process.platform !== 'win32') { // POSIX modes
      assert.equal((await stat(join(cache, keyDir))).mode & 0o777, 0o700);
      assert.equal((await stat(ws)).mode & 0o777, 0o700);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
    }
  } finally {
    await server.close();
    await api.close();
    await removeDir(cache);
  }
});
