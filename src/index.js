"use strict";

import fs from 'node:fs';
import path from 'node:path';
import parser from '@babel/parser';
import traverse from '@babel/traverse';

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
            existingModule.importedBy.push({
                path: importedByPath,
                used: false // TODO
            });
        } else {
            modules.push({
                type: moduleType,
                path: modulePath,
                importedBy: [{
                    path: importedByPath,
                    used: false // TODO
                }]
            });
        }
    }

    function extractImports(filePath) {
        if (parsedFiles.has(filePath)) {
            return;
        }
        parsedFiles.add(filePath);

        const content = fs.readFileSync(filePath, 'utf8');
        const ast = parser.parse(content, {
            sourceType: "module",
            plugins: ["jsx", "typescript", "dynamicImport"]
        });

        traverse.default(ast, {
            ImportDeclaration(npath) {
                const node = npath.node;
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
                        extractImports(absoluteImportPath);
                    }
                } else {
                    const moduleType = isNodeBuiltin(importPath) ? "node" : "npm";
                    addOrUpdateModule(moduleType, importPath, filePath);
                }

            },
            CallExpression(npath) {
                const { callee } = npath.node;
                if (callee.name) {
                    // markAsUsed ?
                    // console.log(callee.name);
                }
            },
            Identifier(npath) {
                const parentType = npath.parent.type;
                if (["VariableDeclarator", "ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(parentType)) {
                    return;
                }
                // markAsUsed ?
                // console.log(npath.node.name);
            }
        });
    }

    extractImports(file);

    const baseDir = path.dirname(file);

    return {
        modules: modules.map(mod => ({
            type: mod.type,
            path: mod.type === "local" ? path.relative(baseDir, mod.path) : mod.path,
            importedBy: mod.importedBy.map(u => {
                return {
                    path: path.relative(baseDir, u.path)
                }
            })
        })),
    };
}