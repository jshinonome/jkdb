import { Buffer } from 'buffer';
import { EventEmitter } from 'events';
import net from 'net';
import tls from 'tls';
import IPC from './ipc';

const IPC_HEADER_LENGTH = 8;
const EMPTY_BUFFER = Buffer.alloc(0);

export class QConnection extends EventEmitter {
  /** @type {net.Socket|tls.TLSSocket|null} */
  #connectingSocket = null;
  /** @type {errorHandler[]} */
  #connectCallbacks = [];
  #frameLength = 0;
  #frameBuffer = EMPTY_BUFFER;

  /**
 * @constructs socketArgs
 * @param  {Object}    socketArgs
 * @param  {string}    [socketArgs.host]
 * @param  {number}    socketArgs.port
 * @param  {string}    [socketArgs.user]
 * @param  {string}    [socketArgs.password]
 * @param  {boolean}   [socketArgs.useBigInt]
 * @param  {boolean}   [socketArgs.enableTLS]
 * @param  {number}    [socketArgs.socketTimeout]
 * @param  {boolean}   [socketArgs.socketNoDelay]
 * @param  {boolean}   [socketArgs.includeNanosecond]
 * @param  {'date' | 'iso' | 'nanoseconds'} [socketArgs.timestampFormat]
 * @param  {boolean}   [socketArgs.dateToMillisecond]
 * @param  {number}    [socketArgs.maxMessageSize]
 */
  constructor(socketArgs) {
    super();
    this.socketArgs = socketArgs;
    this.host = socketArgs.host ?? 'localhost';
    this.port = socketArgs.port;
    this.user = socketArgs.user ?? '';
    this.password = socketArgs.password ?? '';
    this.useBigInt = socketArgs.useBigInt ?? false;
    /** @type {net.Socket|tls.TLSSocket|null} */
    this.socket = null;
    /** @type {function[]} */
    this.callbacks = [];
    this.socketTimeout = socketArgs.socketTimeout ?? 0;
    this.socketNoDelay = socketArgs.socketNoDelay ?? true;
    this.msgBuffer = EMPTY_BUFFER;
    this.enableTLS = socketArgs.enableTLS ?? false;
    this.includeNanosecond = socketArgs.includeNanosecond ?? false;
    this.timestampFormat = socketArgs.timestampFormat;
    if (this.timestampFormat !== undefined && !['date', 'iso', 'nanoseconds'].includes(this.timestampFormat)) {
      throw new TypeError('INVALID_TIMESTAMP_FORMAT');
    }
    this.dateToMillisecond = socketArgs.dateToMillisecond ?? false;
    /** @type {number} */
    this.maxMessageSize = socketArgs.maxMessageSize ?? IPC.DEFAULT_MAX_MESSAGE_SIZE;
    if (!Number.isSafeInteger(this.maxMessageSize) || this.maxMessageSize <= IPC_HEADER_LENGTH || this.maxMessageSize > 0x7fffffff) {
      throw new RangeError('INVALID_MAX_MESSAGE_SIZE');
    }
    this.isConnected = false;
  }

  setSocket(socket) {
    socket.setNoDelay(this.socketNoDelay);
    socket.setTimeout(this.socketTimeout);
    this.socket = socket;
    this.isConnected = true;
    socket.on('end', () => this.emit('end'));
    socket.on('timeout', () => this.emit('timeout'));
    socket.on('error', err => this.emit('error', err));
    socket.once('close', hadError => {
      this.socket = null;
      this.isConnected = false;
      this.#clearFrameBuffer();
      this.#rejectQueries(new Error('LOST_CONNECTION'));
      this.emit('close', hadError);
    });
    socket.on('data', buffer => this.incomingMsgHandler(buffer));
  }

  #rejectQueries(error) {
    const callbacks = this.callbacks;
    this.callbacks = [];
    callbacks.forEach(callback => callback(error, null));
  }

  auth(socket, callback) {
    const userPw = `${this.user}:${this.password}`;
    const n = Buffer.byteLength(userPw, 'ascii');
    const b = Buffer.alloc(n + 2);
    b.write(userPw, 0, n, 'ascii');
    b.writeUInt8(0x3, n);
    b.writeUInt8(0x0, n + 1);
    socket.once('data', (buffer) => {
      if (buffer[0] === 0) {
        return callback(new Error('UNSUPPORTED_KDB_VERSION<=2.5'));
      }
      callback(null, buffer.subarray(1));
    });
    socket.write(b);
  }

  /**
   *
   * @callback errorHandler
   * @param {Error} err
   */

  /**
   *
   * @param {errorHandler} callback
   */
  connect(callback) {
    if (this.isConnected) {
      return callback(null);
    }
    if (this.#connectingSocket) {
      this.#connectCallbacks.push(callback);
      return;
    }
    if (this.socket) {
      this.socket.once('close', () => this.connect(callback));
      return;
    }
    if (this.user === '') {
      this.user = process.env.USER;
    }
    const done = (err, remaining) => {
      if (this.#connectingSocket !== socket) return;
      this.#connectingSocket = null;
      const callbacks = this.#connectCallbacks;
      this.#connectCallbacks = [];
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
      if (!err) {
        try {
          this.setSocket(socket);
        } catch (error) {
          err = error;
        }
      }
      if (err) socket.destroy();
      callbacks.forEach(callback => callback(err));
      if (!err && remaining?.length) this.incomingMsgHandler(remaining);
    };
    const onError = err => done(err);
    const onClose = () => done(new Error('ERR_CONNECTION_CLOSED - Wrong Credentials?'));
    const onConnect = () => this.auth(socket, done);
    const socket = this.enableTLS
      ? tls.connect(this.port, this.host, { rejectUnauthorized: false }, onConnect)
      : net.connect(this.port, this.host, onConnect);
    this.#connectingSocket = socket;
    this.#connectCallbacks.push(callback);
    socket.once('error', onError);
    socket.once('close', onClose);
  }

  /**
   *
   * @param {() => void} [callback]
   */
  close(callback) {
    const socket = this.socket ?? this.#connectingSocket;
    if (!socket) {
      callback?.();
      return;
    }
    if (callback) socket.once('close', () => callback());
    this.isConnected = false;
    if (socket === this.#connectingSocket) {
      socket.destroy();
    } else {
      socket.end();
    }
  }

  /**
   *
   * @param {Buffer} buffer
   */
  incomingMsgHandler(buffer) {
    let offset = 0;
    while (offset < buffer.length) {
      if (this.#frameLength === 0) {
        const hasPartialHeader = this.msgBuffer.length > 0;
        if (hasPartialHeader) {
          const headerEnd = Math.min(buffer.length, offset + IPC_HEADER_LENGTH - this.msgBuffer.length);
          this.msgBuffer = Buffer.concat([this.msgBuffer, buffer.subarray(offset, headerEnd)]);
          offset = headerEnd;
          if (this.msgBuffer.length < IPC_HEADER_LENGTH) return;
        } else if (buffer.length - offset < IPC_HEADER_LENGTH) {
          this.msgBuffer = Buffer.from(buffer.subarray(offset));
          return;
        }

        const header = hasPartialHeader ? this.msgBuffer : buffer;
        const start = hasPartialHeader ? 0 : offset;
        const length = header.readUInt32LE(start + 4);
        if (header[start] !== 1 || header[start + 1] > 2 || header[start + 2] > 1 || length <= IPC_HEADER_LENGTH || length > this.maxMessageSize) {
          const error = new RangeError('INVALID_IPC_FRAME_HEADER');
          this.#clearFrameBuffer();
          this.isConnected = false;
          this.socket?.destroy();
          this.#rejectQueries(error);
          if (this.listenerCount('error')) this.emit('error', error);
          return;
        }

        if (!hasPartialHeader && length <= buffer.length - offset) {
          const end = offset + length;
          this.#dispatchMessage(buffer.subarray(offset, end));
          offset = end;
          continue;
        }
        this.#frameLength = length;
      }

      const buffered = this.msgBuffer.length;
      const end = Math.min(buffer.length, offset + this.#frameLength - buffered);
      const size = buffered + end - offset;
      if (size > this.#frameBuffer.length) {
        // Grow with received bytes to keep copying linear and avoid reserving the whole frame up front.
        const capacity = Math.min(this.#frameLength, Math.max(size, this.#frameBuffer.length * 2));
        this.#frameBuffer = Buffer.allocUnsafe(capacity);
        this.msgBuffer.copy(this.#frameBuffer);
      }
      buffer.copy(this.#frameBuffer, buffered, offset, end);
      offset = end;
      this.msgBuffer = this.#frameBuffer.subarray(0, size);
      if (size < this.#frameLength) return;

      const message = this.msgBuffer;
      this.#clearFrameBuffer();
      this.#dispatchMessage(message);
    }
  }

  #clearFrameBuffer() {
    this.#frameLength = 0;
    this.#frameBuffer = EMPTY_BUFFER;
    this.msgBuffer = EMPTY_BUFFER;
  }

  #dispatchMessage(msg) {
    let obj, err;
    try {
      obj = IPC.deserialize(
        msg, this.useBigInt, this.includeNanosecond, this.dateToMillisecond, this.maxMessageSize, this.timestampFormat
      );
      err = null;
    } catch (e) {
      obj = null;
      err = e;
    }

    const msgType = msg.readUInt8(1);
    if (msgType === 2) {
      this.callbacks.shift()?.(err, obj);
    } else if (msgType === 0) {
      if (!err && Array.isArray(obj) && obj[0] === 'upd') {
        this.emit('upd', obj);
      }
    } else {
      this.socket.write(IPC.ACK);
    }
  }

  /**
   *
   * @callback queryHandler
   * @param {Error} err
   * @param {any} res
   */

  /**
   *
   * @param {string|Array} param
   * @param {queryHandler} callback
   */
  sync(param, callback) {
    if (typeof callback !== 'function') {
      throw new Error('Expecting a callback function as last param');
    }
    if (!this.isConnected) {
      return callback(new Error('NOT_CONNECTED'), null);
    }

    // null or empty list of param
    if (!param || (Array.isArray(param) && param.length === 0)) {
      this.callbacks.push(callback);
    } else {
      const buffer = IPC.serialize(param);
      // sync(1) msg
      buffer.writeUInt8(0x1, 1);
      this.callbacks.push(callback);
      this.socket.write(buffer);
    }
  }

  /**
   *
   * @param {string|Array} param
   * @param {errorHandler} [callback]
   */
  asyn(param, callback) {
    if (!this.isConnected) {
      const error = new Error('NOT_CONNECTED');
      if (callback) return callback(error);
      throw error;
    }
    const buffer = IPC.serialize(param);
    // async(0) msg
    buffer.writeUInt8(0x0, 1);
    if (callback) {
      this.socket.write(buffer, callback);
    } else {
      this.socket.write(buffer);
    }
  }

  /**
   * @returns {Promise<void>}
   */
  connectAsync() {
    return new Promise((resolve, reject) =>
      this.connect(err => err ? reject(err) : resolve())
    );
  }

  /**
   * @param {string|Array} param
   * @returns {Promise<any>}
   */
  syncAsync(param) {
    return new Promise((resolve, reject) =>
      this.sync(param, (err, res) => err ? reject(err) : resolve(res))
    );
  }

  /**
   * @returns {Promise<void>}
   */
  closeAsync() {
    return new Promise(resolve => this.close(resolve));
  }
}
