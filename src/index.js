"use strict";

import fs from 'node:fs';
import path from 'node:path';
import parser from '@babel/parser';
import traverse from '@babel/traverse';
import c from "./c.js";

export default ({
    file,
    recursive = false
}) => {
    const NODE_BUILTINS = new Set([
        'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram',
        'dns', 'domain', 'events', 'fs', 'http', 'https', 'net', 'os',
        'path', 'punycode', 'querystring', 'readline', 'repl', 'stream',
        'string_decoder', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'zlib'
    ]);

    const modules = [];
    const unusedImports = [];
    const parsedFiles = new Set();
    const allImportedItems = {};

    function isLocalModule(importPath) {
        return importPath.startsWith('.');
    }

    function isNodeBuiltin(importPath) {
        return NODE_BUILTINS.has(importPath) || importPath.startsWith('node:');
    }

    function addOrUpdateModule(moduleType, modulePath, importedByPath) {
        const existingModule = modules.find(m => m.path === modulePath);
        if (existingModule) {
            existingModule.importedBy.push(importedByPath);
        } else {
            modules.push({
                type: moduleType,
                path: modulePath,
                importedBy: [importedByPath]
            });
        }
    }

    function extractImportsAndUnused(filePath) {
        if (parsedFiles.has(filePath)) {
            return;
        }
        parsedFiles.add(filePath);

        const content = fs.readFileSync(filePath, 'utf8');
        const ast = parser.parse(content, {
            sourceType: "module",
            plugins: ["jsx", "typescript", "dynamicImport"]
        });

        ast.program.body.forEach(node => {
            if (node.type === 'ImportDeclaration') {
                const importPath = node.source.value;

                node.specifiers.forEach(specifier => {
                    if (specifier.type === 'ImportDefaultSpecifier' || specifier.type === 'ImportSpecifier') {
                        allImportedItems[specifier.local.name] = filePath;
                    }
                });

                if (isLocalModule(importPath)) {
                    const absoluteImportPath = path.resolve(path.dirname(filePath), importPath);
                    addOrUpdateModule('local', absoluteImportPath, filePath);
                    if (recursive) {
                        extractImportsAndUnused(absoluteImportPath);
                    }
                } else {
                    const moduleType = isNodeBuiltin(importPath) ? "node" : "npm";
                    addOrUpdateModule(moduleType, importPath, filePath);
                }
            }
        });

        traverse.default(ast, {
            Identifier(path) {
                if (path.parent.type !== 'ImportSpecifier' && path.parent.type !== 'ImportDefaultSpecifier') {
                    if (allImportedItems.hasOwnProperty(path.node.name)) {
                        delete allImportedItems[path.node.name];
                    }
                }
            }
        });
    }

    extractImportsAndUnused(file);

    const baseDir = path.dirname(file);

    Object.entries(allImportedItems).forEach(([key, value]) => {
        unusedImports.push({
            file: value,
            unusedImport: key
        });
    });

    return {
        modules: modules.map(mod => ({
            type: mod.type,
            path: mod.type === "local" ? path.relative(baseDir, mod.path) : mod.path,
            importedBy: mod.importedBy.map(u => path.relative(baseDir, u))
        })),
        unusedImports: unusedImports
    };
}
