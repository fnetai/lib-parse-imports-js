import { test, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import parseImports from '../.workspace/bun/dist/default/esm/index.js';

// A small project in a folder of its own: an entry that imports in every way the parser reads.
let dir;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'parse-imports-js-'));
  mkdirSync(join(dir, 'ui'));
  writeFileSync(join(dir, 'entry.js'), [
    "import fs from 'node:fs';",
    "import { readFile } from 'fs/promises';",
    "import get from 'lodash/get';",
    "import unused from 'left-pad';",
    "import helper from './helper';",
    "import View from './ui/view.jsx';",
    "const os = require('os');",
    "export const run = async () => {",
    "  const lazy = await import('./lazy.js');",
    "  return [fs.existsSync('.'), readFile, get({}, 'a'), helper(), View, os.platform(), lazy];",
    "};",
  ].join('\n'));
  writeFileSync(join(dir, 'helper.js'), "import chalk from 'chalk';\nexport default () => chalk;\n");
  writeFileSync(join(dir, 'lazy.js'), "export const x = 1;\n");
  writeFileSync(join(dir, 'ui', 'view.jsx'), "import React from 'react';\nexport default () => <div>hi</div>;\n");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const byPath = (list) => Object.fromEntries(list.map((m) => [m.path, m]));

test('classifies each import as local, node or npm, with its package', async () => {
  const result = await parseImports({ file: join(dir, 'entry.js') });
  expect(Object.keys(result)).toEqual(['all', 'unreferenced', 'unnecessary', 'required']);
  const all = byPath(result.all);

  expect(result.all[0].path).toBe('entry.js');
  expect(all['node:fs'].type).toBe('node');
  expect(all['fs/promises'].type).toBe('node');
  expect(all['os'].type).toBe('node');
  expect(all['lodash/get']).toMatchObject({ type: 'npm', package: 'lodash', subpath: 'get' });
  expect(all['left-pad']).toMatchObject({ type: 'npm', package: 'left-pad' });
  expect(all['helper.js'].type).toBe('local');
  expect(all['ui/view.jsx'].type).toBe('local');

  // require() and import() are marked as such
  expect(all['os'].usedByRequireOrDynamicImport).toBe(true);
  expect(all['lazy.js'].usedByRequireOrDynamicImport).toBe(true);

  // Without recursive, the imports of helper.js are not read
  expect(all['chalk']).toBeUndefined();
});

test('reports an import whose name is never used', async () => {
  const result = await parseImports({ file: join(dir, 'entry.js') });
  const unreferenced = result.unreferenced.map((m) => m.path);
  expect(unreferenced).toContain('left-pad');
  expect(result.unnecessary.map((m) => m.path)).toContain('left-pad');
  expect(result.required.map((m) => m.path)).toEqual(
    expect.arrayContaining(['entry.js', 'node:fs', 'fs/promises', 'lodash/get', 'helper.js', 'ui/view.jsx']));

  // require() and import() bind no name, so they are never marked used: they are listed as
  // unreferenced too. usedByRequireOrDynamicImport tells them apart.
  expect(unreferenced.sort()).toEqual(['lazy.js', 'left-pad', 'os']);
  expect(result.unreferenced.filter((m) => !m.usedByRequireOrDynamicImport).map((m) => m.path)).toEqual(['left-pad']);
});

test('follows local files with recursive, and sees JSX', async () => {
  const result = await parseImports({ file: join(dir, 'entry.js'), recursive: true });
  const all = byPath(result.all);
  expect(all['chalk']).toMatchObject({ type: 'npm', package: 'chalk' });
  expect(all['react'].type).toBe('npm');
  expect(all['ui/view.jsx'].usesJSX).toBe(true);
  expect(all['entry.js'].usesJSX).toBe(false);
});

test('finds the file without its extension', async () => {
  const result = await parseImports({ file: join(dir, 'entry') });
  expect(result.all[0].path).toBe('entry.js');
});

test('answers a missing file with an error field, not a throw', async () => {
  const result = await parseImports({ file: join(dir, 'missing.js') });
  expect(result.error).toContain('does not exist');
  expect(result.all).toEqual([]);
});

test('renders the same analysis as a tree, Mermaid or DOT, and writes it to a file', async () => {
  const file = join(dir, 'entry.js');
  expect(await parseImports({ file, format: 'tree' })).toStartWith('entry.js\n');
  expect(await parseImports({ file, format: 'mermaid' })).toStartWith('flowchart');
  expect(await parseImports({ file, format: 'dot' })).toStartWith('digraph');

  const output = join(dir, 'out.json');
  const said = await parseImports({ file, output });
  expect(said).toBe(`Wrote json output to ${output}`);
  expect(JSON.parse(readFileSync(output, 'utf8')).all[0].path).toBe('entry.js');
});

test('classifies ws and undici as npm, bun:sqlite as bun (not npm), and node:fs/fs as node under Bun', async () => {
  const runtimeFile = join(dir, 'runtime-builtins.js');
  writeFileSync(runtimeFile, [
    "import { WebSocketServer } from 'ws';",
    "import { request } from 'undici';",
    "import { Database } from 'bun:sqlite';",
    "import bunMod from 'bun';",
    "import fs from 'node:fs';",
    "import path from 'fs';",
    "export default () => [WebSocketServer, request, Database, bunMod, fs, path];",
  ].join('\n'));

  const result = await parseImports({ file: runtimeFile });
  const all = byPath(result.all);

  expect(all['ws']).toMatchObject({ type: 'npm', package: 'ws' });
  expect(all['undici']).toMatchObject({ type: 'npm', package: 'undici' });
  expect(all['bun:sqlite'].type).toBe('bun');
  expect(all['bun:sqlite'].type).not.toBe('npm');
  expect(all['bun'].type).toBe('bun');
  expect(all['node:fs'].type).toBe('node');
  expect(all['fs'].type).toBe('node');
});
