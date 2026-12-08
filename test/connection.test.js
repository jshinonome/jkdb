import { EventEmitter } from 'node:events';
import net from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { QConnection } from '../src/index';
import IPC from '../src/ipc';

class TestSocket extends EventEmitter {
  setNoDelay() {}
  setTimeout() {}
  write() {}

  end() {
    this.destroy();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    queueMicrotask(() => this.emit('close', false));
  }
}

function acceptConnections() {
  const sockets = [];
  vi.spyOn(net, 'connect').mockImplementation((_port, _host, onConnect) => {
    const socket = new TestSocket();
    sockets.push(socket);
    queueMicrotask(() => {
      if (socket.destroyed) return;
      onConnect();
      socket.emit('data', Buffer.from([3]));
    });
    return socket;
  });
  return sockets;
}

function reply(value) {
  const message = IPC.serialize(value);
  message[1] = 2;
  return message;
}

afterEach(() => vi.restoreAllMocks());

test('shares a pending connect and supports repeated close and reconnect', async () => {
  const sockets = acceptConnections();
  const q = new QConnection({ port: 1999 });

  await Promise.all([q.connectAsync(), q.connectAsync()]);
  expect(sockets).toHaveLength(1);
  expect(q.isConnected).toBe(true);

  await Promise.all([q.closeAsync(), q.closeAsync()]);
  await q.closeAsync();
  expect(q.socket).toBeNull();
  const onAsyncError = vi.fn();
  q.asyn('42', onAsyncError);
  expect(onAsyncError).toHaveBeenCalledWith(new Error('NOT_CONNECTED'));

  await q.connectAsync();
  expect(sockets).toHaveLength(2);
  await q.closeAsync();
});

test('reads a fragmented response and enforces the configured incoming size limit', async () => {
  const sockets = acceptConnections();
  const q = new QConnection({ port: 1999, maxMessageSize: 32 });
  await q.connectAsync();

  const query = q.syncAsync('40+2');
  const message = reply(42);
  sockets[0].emit('data', message.subarray(0, 5));
  sockets[0].emit('data', message.subarray(5));
  await expect(query).resolves.toBe(42);

  const oversized = q.syncAsync('40#"x"');
  sockets[0].emit('data', reply('x'.repeat(40)));
  await expect(oversized).rejects.toThrow('INVALID_IPC_FRAME_HEADER');
  await q.closeAsync();
  expect(q.isConnected).toBe(false);
});

test('assembles a large response and continues through coalesced and partial frames', async () => {
  const sockets = acceptConnections();
  const q = new QConnection({ port: 1999 });
  await q.connectAsync();

  const content = 'x'.repeat(256 * 1024);
  const large = reply(content);
  const last = reply(43);
  const queries = [q.syncAsync('large'), q.syncAsync('42'), q.syncAsync('43')];
  const socket = sockets[0];

  socket.emit('data', large.subarray(0, 3));
  socket.emit('data', large.subarray(3, 8));
  const tail = large.length - 10;
  for (let offset = 8; offset < tail; offset += 4096) {
    socket.emit('data', large.subarray(offset, Math.min(offset + 4096, tail)));
  }
  socket.emit('data', Buffer.concat([large.subarray(tail), reply(42), last.subarray(0, 2)]));
  socket.emit('data', last.subarray(2));

  await expect(Promise.all(queries)).resolves.toStrictEqual([content, 42, 43]);
  expect(q.msgBuffer.buffer.byteLength).toBe(0);
  await q.closeAsync();
});
