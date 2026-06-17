# Developer Guide for "@flownet/lib-parse-imports-js"

## Overview

The "@flownet/lib-parse-imports-js" library analyzes JavaScript and TypeScript
files to extract and analyze their import graph. Starting from an entry file it
discovers every referenced module — via static `import`, `require()`, dynamic
`import()`, and `export ... from` re-exports — and categorizes each as a
**local** file, an **npm** package, or a **Node.js built-in**. It also tracks
which imports are actually used, so it can report unreferenced and unnecessary
modules to help keep a codebase clean.

The result can be returned as a structured object (default) or rendered as a
**Mermaid** diagram, an **ASCII tree**, or a **Graphviz DOT** graph, and
optionally written straight to a file.

## Installation

You can install the "@flownet/lib-parse-imports-js" library using either npm or yarn:

Using npm:

```bash
npm install @flownet/lib-parse-imports-js
```

Using yarn:

```bash
yarn add @flownet/lib-parse-imports-js
```

## API

The default export is an async function. All options are passed as a single object:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `file` | string | _(required)_ | Path to the entry file to analyze. |
| `recursive` | boolean | `false` | Follow local imports to analyze the whole dependency tree. |
| `verbose` | boolean | `false` | Emit verbose `[VERBOSE]` logging to the console for debugging. |
| `format` | `"json"` \| `"mermaid"` \| `"tree"` \| `"dot"` | `"json"` | Output representation (see below). |
| `output` | string | `null` | If set, write the result to this file path and return a short confirmation string instead of the payload. |

### Return value

- With `format: "json"` (the default) the function returns the structured
  analysis object: `{ all, unreferenced, unnecessary, required }`.
- With `format: "mermaid" | "tree" | "dot"` it returns a presentation **string**.
- With `output` set, it writes the rendered result to the file and returns a
  confirmation string (e.g. `Wrote dot output to /abs/path`). `json` is written
  as pretty-printed JSON; other formats are written as-is.

The result object fields:

- **`all`** — every module discovered, each with `type`, `path`, `importedBy`
  (with per-import `used` flags), `usesJSX`, and `usedByRequireOrDynamicImport`.
- **`unreferenced`** — modules whose imports are never used in the importing file.
- **`unnecessary`** — modules that are not required according to the dependency graph.
- **`required`** — modules that are actually used.

## Usage

```javascript
import parseImports from '@flownet/lib-parse-imports-js';

const analyzeImports = async () => {
  const result = await parseImports({
    file: '/path/to/your/file.ts',  // entry file to analyze
    recursive: true,                // analyze imports recursively
  });

  console.log('All Modules:', result.all);
  console.log('Unreferenced:', result.unreferenced);
  console.log('Unnecessary:', result.unnecessary);
  console.log('Required:', result.required);
};

analyzeImports();
```

## Examples

1. **Analyzing a Single File:**
   To analyze a single file without following imports recursively, set `recursive` to `false`.

   ```javascript
   parseImports({
     file: '/path/to/entry-file.ts',
     recursive: false,
   }).then(result => {
     console.log(result);
   });
   ```

2. **Recursive Import Analysis:**
   To analyze your entire project including all nested dependencies, set `recursive` to `true`.

   ```javascript
   parseImports({
     file: '/path/to/project/index.ts',
     recursive: true,
   }).then(result => {
     console.log(result);
   });
   ```

3. **Handling Node Built-in and Npm Modules:**
   The library distinguishes between local, Node.js built-in, and npm modules.
   The built-in list is derived from Node itself (`node:module`'s
   `builtinModules`), so it stays current and covers sub-paths such as
   `fs/promises` and newer modules like `worker_threads`.

   ```javascript
   parseImports({
     file: './src/app.ts',
     recursive: true,
   }).then(result => {
     console.log('Node Built-ins:', result.all.filter(mod => mod.type === 'node'));
     console.log('NPM Modules:', result.all.filter(mod => mod.type === 'npm'));
   });
   ```

4. **Finding Dead Imports:**
   List modules whose imports are never used.

   ```javascript
   parseImports({ file: './src/app.ts', recursive: true })
     .then(result => console.log('Unused:', result.unreferenced.map(m => m.path)));
   ```

## Output Formats

Pass `format` to render the graph instead of returning the raw object. The
visual encoding uses the analysis data: type → colour, dead
(unreferenced/unnecessary) → red dashed, `require()`/dynamic `import()` →
dotted "dynamic" edge, and `usesJSX` → a `jsx` marker.

### Mermaid (`format: "mermaid"`)

Returns a `flowchart` string — ideal for embedding in Markdown / README files or
viewing in a PR. Best for small-to-medium graphs.

```javascript
const diagram = await parseImports({ file: './src/app.ts', recursive: true, format: 'mermaid' });
console.log(diagram); // paste into a ```mermaid code block
```

### Tree (`format: "tree"`)

Returns an ASCII dependency tree rooted at the entry point — a quick,
dependency-free view for the terminal. Shared dependencies are printed once;
later occurrences are marked with `↺`.

```text
app.ts
├─ util.ts
│  └─ sub.ts
├─ dead.ts  (unused-import, dead)
├─ 📦 express
└─ ⚙️  node:fs  (unused-import, dead)
```

### Graphviz DOT (`format: "dot"`)

Returns a Graphviz `digraph` string. Local files are grouped into
`subgraph cluster_*` blocks **by directory** (and npm / node builtins into their
own clusters), so large codebases read as cluster-to-cluster structure rather
than a flat hairball. This is the format to use at scale.

```javascript
const dot = await parseImports({ file: './src/main.ts', recursive: true, format: 'dot' });
```

Render it with Graphviz (use `sfdp` for very large graphs):

```bash
dot  -Tsvg deps.dot -o deps.svg
sfdp -Tsvg deps.dot -o deps.svg   # better layout for thousands of nodes
```

## Writing to a File (`output`)

Set `output` to persist the rendered result. The function writes the file and
returns a confirmation string instead of the payload. Relative paths resolve
against the current working directory; the confirmation reports the absolute path.

```javascript
// Write a DOT graph to disk
await parseImports({
  file: './src/main.ts',
  recursive: true,
  format: 'dot',
  output: 'deps.dot',
});
// → "Wrote dot output to /abs/path/deps.dot"

// Write pretty-printed JSON
await parseImports({ file: './src/main.ts', recursive: true, output: 'deps.json' });
```

## Rendering an existing result

The renderers are also exported as named functions, so you can analyze once and
render the same result object multiple ways without re-parsing:

```javascript
import parseImports, { renderMermaid, renderTree, renderDot } from '@flownet/lib-parse-imports-js';

const result = await parseImports({ file: './src/main.ts', recursive: true });

const mermaid = renderMermaid(result);
const tree    = renderTree(result);
const dot     = renderDot(result);
```

## CLI

When built as a Flownet node, the same options are available as CLI flags:

```bash
# Structured JSON to stdout
fnode cli --file src/main.ts --recursive

# Render a Mermaid / tree / dot graph
fnode cli --file src/main.ts --recursive --format tree
fnode cli --file src/main.ts --recursive --format mermaid

# Render DOT and write it to a file, then turn it into an SVG
fnode cli --file src/main.ts --recursive --format dot --output deps.dot
dot -Tsvg deps.dot -o deps.svg
```

## Acknowledgement

This library leverages several open-source tools, notably Babel's `parser` and
`traverse` modules, which parse and walk the codebase to extract import
statements efficiently, and Graphviz for the DOT output. The contributors to
these tools significantly aid the functionality provided by
"@flownet/lib-parse-imports-js".
