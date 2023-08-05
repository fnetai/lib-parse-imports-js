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

    function markAsUsed(name, filePath) {
        modules.forEach(mod => {
            mod.importedBy.forEach(imp => {
                if (imp.path === filePath && imp.specifiers.includes(name)) {
                    imp.used = true;
                }
            });
        });
    }
    function addOrUpdateModule(moduleType, modulePath, importedByPath, specifiers) {
        const existingModule = modules.find(m => m.path === modulePath);
        if (existingModule) {
            existingModule.importedBy.push({
                path: importedByPath,
                used: false,
                specifiers: specifiers
            });
        } else {
            modules.push({
                type: moduleType,
                path: modulePath,
                importedBy: [{
                    path: importedByPath,
                    used: false,
                    specifiers: specifiers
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

                const specifiers = node.specifiers.map(specifier => specifier.local.name);

                node.specifiers.forEach(specifier => {
                    if (specifier.type === 'ImportDefaultSpecifier' || specifier.type === 'ImportSpecifier') {
                        allImportedItems[specifier.local.name] = filePath;
                    }
                });

                if (isLocalModule(importPath)) {
                    const absoluteImportPath = path.resolve(path.dirname(filePath), importPath);
                    addOrUpdateModule('local', absoluteImportPath, filePath, specifiers);
                    if (recursive) {
                        extractImports(absoluteImportPath);
                    }
                } else {
                    const moduleType = isNodeBuiltin(importPath) ? "node" : "npm";
                    addOrUpdateModule(moduleType, importPath, filePath, specifiers);
                }

            },
            CallExpression(npath) {
                const { callee } = npath.node;
                if (callee.name) {
                    markAsUsed(callee.name, filePath);
                }
            },
            Identifier(npath) {
                const parentType = npath.parent.type;
                if (["VariableDeclarator", "ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(parentType)) {
                    return;
                }
                markAsUsed(npath.node.name, filePath);
            }
        });
    }

    extractImports(file);

    const baseDir = path.dirname(file);
    const entryPoint = path.relative(baseDir, file);

    const modulesInfo = modules.map(mod => ({
        type: mod.type,
        path: mod.type === "local" ? path.relative(baseDir, mod.path) : mod.path,
        importedBy: mod.importedBy.map(u => {
            return {
                path: path.relative(baseDir, u.path),
                used: u.used,
            }
        })
    }));

    const orphanedModules = modulesInfo.filter(mod => {
        return mod.importedBy.every(importedBy => !importedBy.used);
    });

    function dfs(node, visited, graph, result, entry) {
        visited.add(node);

        if (graph[node]) {
            for (let neighbor of graph[node]) {
                if (!visited.has(neighbor)) {
                    dfs(neighbor, visited, graph, result, entry);
                }
            }
        }

        // Exclude the entry point from the unused modules list
        if (node !== entry && !result.includes(node)) {
            result.push(node);
        }
    }

    // Compute dependency graph
    const dependencyGraph = {};
    modulesInfo.forEach(mod => {
        if (mod.type === "local") {
            dependencyGraph[mod.path] = mod.importedBy.map(i => i.path);
        }
    });

    // Initialize visited set and result list
    const visited = new Set();
    let overallUnused = [];

    // For each orphaned module, add to overallUnused list if it's an npm or node module, 
    // otherwise traverse the dependency tree using DFS
    orphanedModules.forEach(mod => {
        if (mod.type === 'npm' || mod.type === 'node') {
            overallUnused.push(mod.path);
        } else {
            dfs(mod.path, visited, dependencyGraph, overallUnused, entryPoint);
        }
    });

    overallUnused = overallUnused.map(modPath => modulesInfo.find(mod => mod.path === modPath));

    const requiredModules = modulesInfo.filter(mod => !overallUnused.includes(mod));

    return {
        all: modulesInfo,
        unreferenced: orphanedModules,
        unnecessary: overallUnused,
        required: requiredModules,
    };
}