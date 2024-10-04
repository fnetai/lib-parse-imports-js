# Developer Guide for "@flownet/lib-parse-imports-js"

## Overview

The "@flownet/lib-parse-imports-js" library is designed to assist developers in analyzing JavaScript files to extract and analyze import paths. Its primary function is to identify all external modules, both local and npm-based, used within a JavaScript project. The library provides insights into imported modules, categorizing them into necessary and unnecessary modules based on their usage within the codebase.

## Installation

You can install the "@flownet/lib-parse-imports-js" library using either npm or yarn. Here's how you can do it:

Using npm:
```bash
npm install @flownet/lib-parse-imports-js
```

Using yarn:
```bash
yarn add @flownet/lib-parse-imports-js
```

## Usage

Below is a basic example of how to use the library to parse and analyze import statements in a JavaScript file. The main entry point to the library is the `index` function, which you can use as follows:

```javascript
import parseImports from '@flownet/lib-parse-imports-js';

// Example usage
const analyzeImports = async () => {
  const result = await parseImports({
    file: '/path/to/your/file.js',  // specify the path to the JavaScript file
    recursive: true,                // whether to analyze imports recursively
  });

  console.log('All Modules:', result.all);
  console.log('Unreferenced:', result.unreferenced);
  console.log('Unnecessary:', result.unnecessary);
  console.log('Required:', result.required);
};

analyzeImports();
```

## Examples

Here are some scenario-based examples that illustrate the core functionality of this library:

1. **Analyzing a Single File:**
   To analyze a single file without following imports recursively, set the `recursive` option to `false`.

   ```javascript
   parseImports({
     file: '/path/to/entry-file.js',
     recursive: false,
   }).then(result => {
     console.log(result);
   });
   ```

2. **Recursive Import Analysis:**
   When you want to analyze your entire project, including all nested dependencies, set `recursive` to `true`.

   ```javascript
   parseImports({
     file: '/path/to/project/index.js',
     recursive: true,
   }).then(result => {
     console.log(result);
   });
   ```

3. **Handling Node Built-in and Npm Modules:**
   The library can distinguish between local, Node.js built-in, and npm modules, organizing them accordingly in the output.

   ```javascript
   parseImports({
     file: './src/app.js',
     recursive: true,
   }).then(result => {
     console.log('Node Built-ins:', result.all.filter(mod => mod.type === 'node'));
     console.log('NPM Modules:', result.all.filter(mod => mod.type === 'npm'));
   });
   ```

## Acknowledgement

This library leverages several open-source tools and libraries, notably Babel's `parser` and `traverse` modules, which are critical in parsing and walking through codebase to extract import statements efficiently. The contributors to these tools significantly aid in the development of functionalities provided by "@flownet/lib-parse-imports-js".