---
tags:
  - parse-imports-js
  - flownet
  - index
  - node
  - imports
  - dependencies

summary: |
  The index for `fnetai/lib-parse-imports-js` (`@fnet/parse-imports-js`, formerly
  `@flownet/lib-parse-imports-js`): a Flownet node that reads a JavaScript or TypeScript file,
  and optionally the local files it imports, and lists every module it imports as local, node
  built-in or npm. The Flownet CLI uses it to find the npm dependencies of a node, the node
  built-ins to keep out of a bundle, and whether an entry uses JSX.

queries:
  # Questions
  - "What is @fnet/parse-imports-js?"
  - "How does the Flownet CLI find the npm dependencies of a node?"
  - "What happened to @flownet/lib-parse-imports-js?"

  # Noun/keyword phrases
  - "parse-imports-js"
  - "import graph of a JavaScript file"

  # Imperative/task forms
  - "List the npm packages a JavaScript file imports"
---

# `@fnet/parse-imports-js`

A Flownet node that reads the imports of a JavaScript or TypeScript file. It says which modules
are local files, node built-ins or npm packages, which imported names are used, and whether a
file uses JSX. It can follow local files, and draw the graph as a tree, Mermaid or DOT.

| Document | What it answers |
|---|---|
| [reference/parse-imports-js.md](expert/reference/parse-imports-js.md) | What it reads, the input, the result, where the Flownet CLI uses it, how to build and test it, its limits, and the move from `@flownet/lib-parse-imports-js` to `@fnet/parse-imports-js`. |

Sources synced with it: `src/` (the parser and its renderers) and `fnet/` (the input and
output schemas and the how-to).
