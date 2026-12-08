/**
 * Copyright (c) 2021 Jo Shinonome
 *
 * This software is released under the MIT License.
 * https://opensource.org/licenses/MIT
 */

import { isBuiltin } from 'node:module';
import { transformAsync } from '@babel/core';
import terser from '@rollup/plugin-terser';

export default {
  input: 'src/index.js',
  external: isBuiltin,
  output: {
    file: 'jkdb.min.js',
    format: 'cjs',
    name: 'jkdb',
    compact: true
  },
  plugins: [
    {
      name: 'babel',
      renderChunk(code, { fileName }) {
        return transformAsync(code, { filename: fileName });
      }
    },
    terser()
  ]
};
