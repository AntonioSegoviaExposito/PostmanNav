// Shared test helpers: temp dirs, a fake Postman API on a local port, and an MCP client over stdio.
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'server.js');

export const tempDir = () => mkdtemp(join(tmpdir(), 'postman-nav-test-'));
export const removeDir = (dir) => rm(dir, { recursive: true, force: true });

export async function writeJson(file, value) {
  await writeFile(file, JSON.stringify(value));
  return file;
}

// Starts the real server over stdio; `env` is all the environment it gets besides the SDK's safe defaults.
export async function startServer(env = {}) {
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env }));
  return {
    listTools: () => client.listTools(),
    // Tool errors (isError results or protocol errors) come back as { isError: true }.
    async call(args) {
      try {
        const res = await client.callTool({ name: 'postman_nav', arguments: args });
        return { text: res.content.map((c) => c.text).join('\n'), isError: !!res.isError };
      } catch (e) {
        return { text: e.message, isError: true };
      }
    },
    close: () => client.close(),
  };
}

// A local HTTP server standing in for api.getpostman.com. `handler(req, res)` answers each request.
export async function fakePostman(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

export function reply(res, body, status = 200, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}
