import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readCollection, readDir } from '../src/sources.js';
import { removeDir, startServer, tempDir, writeJson } from './helpers.js';

const col = (name, items = ['Ping']) => ({
  info: { name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: items.map((n) => ({ name: n, request: { method: 'GET', url: 'https://a.test' } })),
});

test('an unchanged file is parsed once; a changed one is parsed again', async () => {
  const dir = await tempDir();
  try {
    const file = await writeJson(join(dir, 'a.postman_collection.json'), col('A'));
    const first = await readCollection(file);
    assert.equal(await readCollection(file), first);

    await writeJson(file, col('A', ['Ping', 'Pong'])); // new size
    const second = await readCollection(file);
    assert.notEqual(second, first);
    assert.equal(second.item.length, 2);

    await writeJson(file, col('B', ['Pong', 'Ping'])); // same size, newer mtime
    const when = new Date(Date.now() + 5000);
    await utimes(file, when, when);
    assert.equal((await readCollection(file)).name, 'B');
  } finally {
    await removeDir(dir);
  }
});

test('a file that is not a collection keeps failing and recovers once it is replaced', async () => {
  const dir = await tempDir();
  try {
    const file = await writeJson(join(dir, 'x.json'), { hello: 'world' });
    await assert.rejects(readCollection(file), /not a Postman collection/);
    await assert.rejects(readCollection(file), /not a Postman collection/);
    await writeJson(file, col('Now valid', ['One', 'Two', 'Three']));
    assert.equal((await readCollection(file)).name, 'Now valid');
  } finally {
    await removeDir(dir);
  }
});

test('readDir lists collections and skips package files, environments and node_modules', async () => {
  const dir = await tempDir();
  try {
    await writeJson(join(dir, 'orders.postman_collection.json'), col('Orders'));
    await writeJson(join(dir, 'renamed.json'), col('Renamed'));
    await writeJson(join(dir, 'package.json'), { name: 'x' });
    await writeJson(join(dir, 'package-lock.json'), { lockfileVersion: 3 });
    await writeJson(join(dir, 'staging.postman_environment.json'), { name: 'staging', values: [] });
    await writeFile(join(dir, 'notes.json'), 'not json at all');
    await mkdir(join(dir, 'node_modules'));
    await mkdir(join(dir, 'Team'));
    const kids = await readDir({ dir }, {});
    assert.deepEqual(kids.map((k) => k.name), ['Orders', 'Renamed', 'Team']);
  } finally {
    await removeDir(dir);
  }
});

test('the server sees a collection edited between two calls', async () => {
  const dir = await tempDir();
  const file = await writeJson(join(dir, 'c.postman_collection.json'), col('C'));
  const server = await startServer();
  try {
    assert.match((await server.call({ collection: file })).text, /Ping/);
    await writeJson(file, col('C', ['Renamed request']));
    const after = await server.call({ collection: file });
    assert.match(after.text, /Renamed request/);
    assert.ok(!after.text.includes('Ping'));
  } finally {
    await server.close();
    await removeDir(dir);
  }
});
