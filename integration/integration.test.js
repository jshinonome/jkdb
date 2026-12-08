import { spawn } from 'node:child_process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { QConnection } from '../src/index';

function startQ(port) {
  const child = spawn('q', ['-q', '-p', String(port)]);
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.setEncoding('utf8');
  child.stdin.on('error', () => {});

  function run(command) {
    return new Promise((resolve, reject) => {
      const marker = 'jkdb-command-complete';
      let stdout = '';
      const onData = chunk => {
        stdout += chunk;
        if (stdout.includes(marker)) finish();
      };
      const onClose = code => finish(new Error(`q exited with code ${code}\n${stderr.trim()}`));
      const finish = error => {
        child.stdout.off('data', onData);
        child.stdout.resume();
        child.off('error', finish);
        child.off('close', onClose);
        if (error) reject(error);
        else resolve();
      };
      child.stdout.on('data', onData);
      child.once('error', finish);
      child.once('close', onClose);
      child.stdin.write(`${command}\n-1 "${marker}";\n`);
    });
  }

  return { child, run };
}

const port = 1999;
const q = new QConnection({ port });
let server;

beforeAll(async () => {
  server = startQ(port);
  await server.run('');
  await q.connectAsync();
});

afterAll(async () => {
  server?.child.kill();
  await q.closeAsync();
});

test('connect to kdb without credentials', async () => {
  await expect(q.syncAsync('sum til 10')).resolves.toBe(45);
});

test('round trips a large long vector and receives a large mixed table', async () => {
  const size = 65536;
  const longs = Array.from({ length: size }, (_, i) => (i - size) * 4294967297);
  longs[Symbol.for('kType')] = 'j';
  await expect(q.syncAsync(['{x}', longs])).resolves.toStrictEqual(longs);

  const table = await q.syncAsync('([] sym:65536#`AAPL`MSFT; price:"f"$til 65536; size:til 65536; time:2024.01.01D00:00:00.000000000+til 65536)');
  expect(table.sym).toHaveLength(size);
  expect(table.sym.at(-1)).toBe('MSFT');
  expect(table.price.at(-1)).toBe(size - 1);
  expect(table.size.at(-1)).toBe(size - 1);
  expect(table.time[0]).toStrictEqual(new Date('2024-01-01T00:00:00Z'));
});

test('receives exact raw timestamp nanoseconds with the explicit format', async () => {
  const client = new QConnection({ port, includeNanosecond: true, timestampFormat: 'nanoseconds' });
  try {
    await client.connectAsync();
    await expect(client.syncAsync('1999.12.31D23:59:59.999999999')).resolves.toBe(-1n);

    const expected = [757382400000000001n, null, null, null];
    expected[Symbol.for('kType')] = 'p';
    await expect(client.syncAsync('`timestamp$757382400000000001 0N 0W -0W')).resolves.toStrictEqual(expected);

    const exact = [-1n, 757382400000000001n];
    exact[Symbol.for('kType')] = 'p';
    await expect(client.syncAsync(['{x}', exact])).resolves.toStrictEqual(exact);
  } finally {
    await client.closeAsync();
  }
});

test('ack sync', async () => {
  await server.run('(first key .z.W)@".z.D";');
  await expect(q.syncAsync('18')).resolves.toBe(18);
});

test('ack async', async () => {
  await server.run('(neg first key .z.W)@".z.D";');
  await expect(q.syncAsync('18')).resolves.toBe(18);
});

test('query a deferred async API', async () => {
  await expect(q.syncAsync(['{-30!(::);-30!(.z.w;0b;`test)}', ''])).resolves.toBe('test');
});

test('connect to kdb with wrong credentials', async () => {
  await q.syncAsync('.z.pw:{and[x~`test;y~"test"]}');
  const client = new QConnection({ port, user: 'test', password: 'dummy' });
  try {
    await expect(client.connectAsync()).rejects.toThrow('ERR_CONNECTION_CLOSED - Wrong Credentials?');
  } finally {
    await client.closeAsync();
    q.asyn('\\x .z.pw');
  }
});

test('connect to kdb with correct credentials', async () => {
  await q.syncAsync('.z.pw:{and[x~`test;y~"test"]}');
  const client = new QConnection({ port, user: 'test', password: 'test' });
  try {
    await client.connectAsync();
  } finally {
    await client.closeAsync();
  }
});

test('lost connection while querying', async () => {
  const port = 1998;
  const server = startQ(port);
  const client = new QConnection({ port });
  try {
    await server.run('');
    await client.connectAsync();
    await expect(client.syncAsync('exit 0')).rejects.toThrow('LOST_CONNECTION');
  } finally {
    server.child.kill();
    await client.closeAsync();
  }
});
