import nx from '@nx/eslint-plugin';
import baseConfig from '../../eslint.config.mjs';
import { dirname, relative, resolve, sep } from 'node:path';

const APP = resolve(import.meta.dirname, 'src/app');
const CORE = new Set(['core', 'api']);
const MAY_IMPORT = {
  root: ['root', 'core', 'shell', 'domain', 'features'],
  core: ['core'],
  shell: ['core', 'domain', 'shell'],
  domain: ['core', 'domain'],
  features: ['core', 'shell', 'domain', 'features'],
};

/** The layer of an absolute path, or null when it is outside src/app. */
function layerOf(path) {
  const rel = relative(APP, path);
  if (rel.startsWith('..')) return null;
  const parts = rel.split(sep);
  if (parts.length === 1) return { layer: 'root', name: 'root' };
  const [top, second] = parts;
  if (CORE.has(top)) return { layer: 'core', name: 'core' };
  if (top === 'shell' || top === 'domain') return { layer: top, name: top };
  if (top === 'features') {
    return { layer: 'features', name: `features/${second}`, feature: second };
  }
  return { layer: 'root', name: 'root' };
}

const layers = {
  meta: {
    type: 'problem',
    messages: {
      wrongLayer: '{{from}} may not import {{to}} ("{{source}}").',
    },
    schema: [],
  },
  create(context) {
    const from = layerOf(context.filename);
    if (!from) return {};
    const check = (node) => {
      const source = node.source?.value;
      if (typeof source !== 'string' || !source.startsWith('.')) return;
      const to = layerOf(resolve(dirname(context.filename), source));
      if (!to) return;
      const allowed =
        MAY_IMPORT[from.layer].includes(to.layer) &&
        !(from.layer !== 'root' && to.layer === 'root') &&
        !(
          to.layer === 'features' &&
          from.layer === 'features' &&
          to.feature !== from.feature
        );
      if (!allowed) {
        context.report({
          node: node.source,
          messageId: 'wrongLayer',
          data: { from: from.name, to: to.name, source },
        });
      }
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
};

export default [
  { ignores: ['**/src/app/api/client'] },
  ...nx.configs['flat/angular'],
  ...nx.configs['flat/angular-template'],
  ...baseConfig,
  {
    files: ['**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@angular/common/http',
              importNames: ['HttpClient'],
              message:
                'Call the API through the generated SDK (api/client), not HttpClient.',
            },
          ],
        },
      ],
      '@angular-eslint/directive-selector': [
        'error',
        {
          type: 'attribute',
          prefix: 'app',
          style: 'camelCase',
        },
      ],
      '@angular-eslint/component-selector': [
        'error',
        {
          type: 'element',
          prefix: 'app',
          style: 'kebab-case',
        },
      ],
    },
  },
  {
    files: ['**/*.ts'],
    plugins: { apollo: { rules: { layers } } },
    rules: { 'apollo/layers': 'error' },
  },
  {
    files: ['**/*.html'],
    // Override or add rules here
    rules: {},
  },
];
