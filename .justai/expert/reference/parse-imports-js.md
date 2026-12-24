---
tags:
  - parse-imports-js
  - reference
  - imports
  - dependencies
  - babel
  - node

summary: |
  The reference for `@fnet/parse-imports-js`: a Flownet node that parses a JavaScript or
  TypeScript file with Babel and lists the modules it imports (static import, require(),
  dynamic import(), export ... from), each as local, node or npm, with the package and subpath
  of an npm import, which imported names are used, and whether a file uses JSX. With recursive
  it follows local files. It returns { all, unreferenced, unnecessary, required }, or a tree,
  Mermaid or DOT string. The Flownet CLI uses it to write a node's npm dependencies, to keep
  node built-ins out of a bundle, and to see whether an app or cli entry uses JSX. Covers the
  Babel 7 pin, its limits, and the npm name: the old @flownet/lib-parse-imports-js stays on
  npm and gets no updates.

queries:
  # Questions
  - "How does the Flownet CLI know which npm packages a node needs?"
  - "How does the Flownet CLI know that an entry file uses JSX?"
  - "What does parse-imports-js return?"
  - "What is the difference between unreferenced, unnecessary and required in parse-imports-js?"
  - "Why is a module loaded with require() listed as unreferenced?"
  - "Why does parse-imports-js pin Babel 7?"
  - "Should I use @flownet/lib-parse-imports-js or @fnet/parse-imports-js?"

  # Noun/keyword phrases
  - "parse-imports-js recursive format mermaid tree dot output"
  - "usesJSX usedByRequireOrDynamicImport importedBy"
  - "renderMermaid renderTree renderDot"

  # Imperative/task forms
  - "Draw the import graph of a JavaScript project"
  - "Find unused imports in a file"
---

# `@fnet/parse-imports-js`

## What it is for

A build needs to know what a source file imports. Which npm packages go into
`package.json`? Which node built-ins stay out of the bundle? Does the entry use JSX? This
node answers from the source itself. It parses the file with Babel, with no bundler and no
running of the code, so the answer is the same every time for the same files.

## Input

| Field | Default | |
|---|---|---|
| `file` | required | the entry file; the extension may be left out (`.js`, `.jsx`, `.mjs`, `.ts`, `.tsx` are tried) |
| `recursive` | `false` | follow local imports and read those files too |
| `format` | `json` | `json` (the object below), or a string: `tree`, `mermaid`, `dot` |
| `output` | none | write the result to this file, and return `Wrote <format> output to <path>` |
| `verbose` | `false` | log each step with `[VERBOSE]` |

## What it reads

- `import ... from '<x>'`, with the names it binds;
- `require('<x>')` and `import('<x>')` with a string;
- `export ... from '<x>'` and `export * from '<x>'` of a local file.

Each module is one of:

| `type` | When |
|---|---|
| `local` | the path starts with `.`; it is resolved to a file |
| `node` | a real Node.js built-in, with or without `node:` (`fs`, `fs/promises`, `node:path`); derived from `node:module` with Bun-only entries and Bun's npm shims (`ws`, `undici`) excluded so classification is identical under Node and Bun |
| `bun` | a Bun built-in (`bun`, `bun:sqlite`, `bun:test`, …), never treated as an npm package |
| `npm` | anything else (including `ws` and `undici`); also gets `package` and `subpath` (`lodash/get` → `lodash`, `get`) |

## What it returns

```js
import parseImports from '@fnet/parse-imports-js';

const { all, unreferenced, unnecessary, required } = await parseImports({ file: 'src/index.js', recursive: true });
```

- `all`: every module. The entry file is first. Each has `type`, `path`, `importedBy`
  (`[{ path, used }]`, one per importing file), `usesJSX` and `usedByRequireOrDynamicImport`.
  Local paths, and the paths in `importedBy`, are relative to the entry file's folder.
- `unreferenced`: modules none of whose imported names is used where they are imported.
- `unnecessary`: starts from `unreferenced`. For an unreferenced local file it also walks
  up its `importedBy` and adds the files that import it, but never the entry, nor a file whose
  import by the entry is used. Often it is the same list as `unreferenced`.
- `required`: `all` without `unnecessary`.

A missing file is not a throw. It answers `{ error: 'File <file> does not exist', all: [], ... }`.

The renderers are exported too: `renderTree(result)`, `renderMermaid(result)` and
`renderDot(result)` draw a result that was already computed.

## Who composes it

The Flownet CLI (`fnetai/cli`) imports it as `@flownet/lib-parse-imports-js`, pinned to
0.4.6:

- **The npm dependencies of a node or a flow library** (`src/builder/runtimes/bun/node-builder.js`,
  `flow-builder.js`, `src/builder/api/create-package-json/index.js`): it reads the source
  recursively. Each `npm` module that the project does not name in `dependencies:` gets a
  version range from `@fnet/npm-pick-versions` (`minorRange`, `count: 1`).
- **Node built-ins out of the bundle** (`src/builder/api/create-rollup/index.js`): the `node`
  modules become externals of the rollup config.
- **JSX** (`src/builder/api/init-features/index.js`, `bun.js`): `usesJSX` of the local files
  of the app and cli entries sets `features.app_uses_jsx`, `cli_uses_jsx` and the `_entry_`
  forms.
- **Can a step be read?** (`flow-builder.js`, `unreadStepOf`): under node, it parses a step's
  file to find one that cannot be read; under bun, Bun's own transpiler does that.

The CLI reads `all`, `type`, `package`, `subpath` and `usesJSX`. It does not read
`unreferenced`, `unnecessary` or `required`.

## The npm name

The node was published as `@flownet/lib-parse-imports-js` (last version 0.4.7). From its next
release it is published as `@fnet/parse-imports-js`. The old name stays on npm and gets no
more updates. The CLI moves to the new name in a change of its own.

The deploy target (`fnet/targets.yaml`, `npm-publish`) carries the version on: the first
`@fnet/parse-imports-js` release is 0.4.8. The program it installs is
`fnet-parse-imports-js`.

## Build, test and run

```sh
fnode build                 # runtime bun: .workspace/bun/dist/default/esm and dist/cli/esm
bun test test               # test/parse-imports.test.js
bun .workspace/bun/dist/cli/esm/index.js --file src/index.js --recursive --format tree
```

The test writes a small project in a temporary folder and checks the types, `package` and
`subpath`, `require()` and `import()`, `recursive`, JSX, a file named without its extension,
a missing file, the three drawings and `output`.

### Babel 7 is pinned

`fnode.yml` names `@babel/parser` and `@babel/traverse` at `^7.28` in `dependencies:`.
Without them the build takes the newest major, Babel 8. Babel 8's parser has no default
export, so the built library fails as it loads (`Missing 'default' export`). Babel 8 also
gives `import()` its own node type, which `src/index.js` does not read yet. Moving to Babel 8
is a change of its own.

It depends on two other nodes still under `@flownet`: `@flownet/lib-parse-npm-path` (the
`package` and `subpath` of an npm path) and `@flownet/lib-node-path-resolve` (finding a file
without its extension).

## Limits

- **`require()` and `import()` bind no name**, so they are never marked used: their modules are
  in `unreferenced` and `unnecessary` too. `usedByRequireOrDynamicImport: true` tells them
  apart.
- **A re-export is not a use.** A file that is only re-exported (`export * from './x'`) is
  listed with `used: false`.
- **JSX alone does not use `React`.** `import React from 'react'` is listed as unused when
  only JSX refers to the file's components. A component used as `<Name />` is marked used.
- **Only string specifiers.** `require(name)` or ``import(`./${x}`)`` is not read.
- **A local file imported and re-exported by the same file** has two `importedBy` entries, and
  the tree draws it twice.
