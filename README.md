# jkdb

[![](https://img.shields.io/npm/dm/jkdb?labelColor=4a148c&color=9c27b0&style=flat)](https://www.npmjs.com/package/jkdb)

A zero dependency javascript Node.js package to interface with kdb+/q (v2.6+).

## Installation

```
npm install --save-dev jkdb
```

## Quick Start

### Connect to a q Process

```javascript
const { QConnection } = require("jkdb");
const q = new QConnection({ port: 1800 });
q.connect((err) => {
  if (err) throw err;
  console.log("connected");
  // send query from here
});
```

### Connect to a TLS-protected q Process

```javascript
const { QConnection } = require("jkdb");
const q = new QConnection({ port: 1800, enableTLS: true });
q.connect((err) => {
  if (err) throw err;
  console.log("connected");
  // send query from here
});
```

### Connect to a q Process with Credentials

```javascript
const { QConnection } = require("jkdb");
const q = new QConnection({ port: 1800, user: "user", password: "password" });
q.connect((err) => {
  if (err) throw err;
  console.log("connected");
  // send query from here
});
```

### Send a Sync Query

```javascript
q.sync("(+/) til 10", (err, res) => {
  if (err) throw err;
  console.log("result: ", res);
  // result: 45
});
```

### Send a Sync Function Call

```javascript
q.sync(["(*/)", [22, 27, 45]], (err, res) => {
  if (err) throw err;
  console.log("result: ", res);
  // result: 26730
});
```

### Send a Sync Function Call with Multiple Parameters

```javascript
q.sync(
  [
    "mmu",
    [1, 2, 3],
    [
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ],
  ],
  (err, res) => {
    if (err) throw err;
    console.log("result: ", res);
    // result: 30,36,42
  }
);
```

### Send an Async Query

```javascript
q.asyn("show 99", (err) => {
  if (err) throw err;
});
```

### Send an Async Function Call

```javascript
q.asyn(["show", 99], (err) => {
  if (err) throw err;
});
```

### Subscribe

```javascript
q.on("upd", (msg) => {
  console.log(msg);
});

q.sync(".u.sub[`trade;`7203.T]", (err, _res) => {
  if (err) throw err;
});
```

### Close q Connection

```javascript
q.close(() => {
  console.log("closed");
});
```

## Promise API

All connection methods have Promise-based variants for use with async/await.

### Connect, Query and Close

```javascript
const { QConnection } = require("jkdb");
const q = new QConnection({ port: 1800 });

await q.connectAsync();
const res = await q.syncAsync("(+/) til 10");
console.log("result: ", res);
// result: 45
await q.closeAsync();
```

### Connection options

- `socketTimeout` sets the socket idle timeout in milliseconds. The default `0` disables the idle timeout.
- `maxMessageSize` limits incoming wire messages and their decompressed size in bytes. The default is 64 MiB. Set it higher for queries or subscriptions that return larger messages.

## Development

Run `mise install` to install the Node.js and Yarn versions pinned in `mise.toml`. If mise asks for trust during setup, run `mise trust mise.toml` after reviewing the file.

Run `yarn test` for the Vitest unit suite and `yarn integration` for the integration suite. The integration suite requires a working `q` executable on `PATH`. Run `yarn build` to test, emit TypeScript declarations, and create the npm tarball.

## Date Types

### Deserialization

`useBigInt` controls the decoding of q longs. Set `timestampFormat` to `'date'`, `'iso'`, or `'nanoseconds'` to choose how q timestamps are returned. An explicit `timestampFormat` takes precedence over `includeNanosecond`. Without either option, timestamps are returned as `Date` objects. The `'nanoseconds'` format returns signed `BigInt` offsets from `2000-01-01T00:00:00Z`.

| k type     | argument          | javascript type | k null                           | infinity | -infinity |
| ---------- | ----------------- | --------------- | -------------------------------- | -------- | --------- |
| boolean    |                   | Boolean         |                                  |          |           |
| guid       |                   | String          | 00000000000000000000000000000000 |          |           |
| byte       |                   | Number          |                                  |          |           |
| short      |                   | Number          | NaN                              | Infinity | -Infinity |
| int        |                   | Number          | NaN                              | Infinity | -Infinity |
| long       |                   | Number          | NaN                              | Infinity | -Infinity |
| long       | useBigInt         | BigInt          | NaN                              | Infinity | -Infinity |
| real       |                   | Number          | NaN                              | Infinity | -Infinity |
| float      |                   | Number          | NaN                              | Infinity | -Infinity |
| char       |                   | String          | ' '                              |          |           |
| symbol     |                   | String          | ''                               |          |           |
| timestamp  |                   | Date            | null                             | null     | null      |
| timestamp  | includeNanosecond | String          | ''                               | ''       | ''        |
| timestamp  | timestampFormat `nanoseconds` | BigInt | null                         | null     | null      |
| month      |                   | String          | null                             | null     | null      |
| date       |                   | Date            | null                             | null     | null      |
| date       | dateToMillisecond | Number          | NaN                              | Infinity | -Infinity |
| datetime   |                   | Date            | null                             | null     | null      |
| datetime   | dateToMillisecond | Number          | NaN                              | Infinity | -Infinity |
| timespan   |                   | String          | null                             | null     | null      |
| minute     |                   | String          | null                             | null     | null      |
| second     |                   | String          | null                             | null     | null      |
| time       |                   | String          | null                             | null     | null      |
| dict       |                   | Object          |                                  |          |           |
| list       |                   | Array           |                                  |          |           |
| table      |                   | Object          |                                  |          |           |
| lambda     |                   | String          |                                  |          |           |
| projection |                   | Array           |                                  |          |           |

### Serialization

#### Atom

| javascript type | k type    |
| --------------- | --------- |
| Boolean         | boolean   |
| Number          | float     |
| String          | chars     |
| Date            | timestamp |

#### Array

| javascript type | Symbol.for('kType') | k type    |
| --------------- | ------------------- | --------- |
| Boolean Array   | b                   | boolean   |
| String Array    | g                   | guid      |
| Number Array    | i                   | int       |
| Number Array    | j                   | long      |
| Number Array    | f                   | float     |
| String Array    | c                   | char      |
| String Array    | s                   | symbol    |
| Date Array      | p                   | timestamp |
| BigInt Array    | p                   | timestamp nanoseconds since `2000-01-01T00:00:00Z` |
| Date Array      | d                   | date      |
| Date Array      | z                   | datetime  |

Use `Symbol.for('kType')` to specify k type for the array, e.g.

```javascript
const ints = [99, 11, 3, 3];
ints[Symbol.for("kType")] = "j";
```

#### Object without meta

Convert to a dictionary, keys are symbols, e.g.

```javascript
const dict = { sym: "8306.T", price: 668.2 };
```

#### Object with meta

Convert to a table, e.g.

```javascript
const table = {
  sym: ["AXJO", "AXJO"],
  date: [new Date("2021-05-13"), new Date("2021-05-14")],
  open: [7000, 6000],
};
table[Symbol.for("meta")] = {
  c: ["sym", "date", "open"],
  t: ["s", "d", "f"],
};
```
