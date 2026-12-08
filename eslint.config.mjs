import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'jkdb.min.js', 'target/**'] },
  js.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      'no-var': 'error',
      indent: ['error', 2, { SwitchCase: 1 }],
      'linebreak-style': ['error', 'unix'],
      quotes: ['error', 'single'],
      semi: ['error', 'always'],
      camelcase: 'error',
      'no-unused-vars': 'off'
    }
  }
];
