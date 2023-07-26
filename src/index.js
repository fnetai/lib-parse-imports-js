"use strict";

import fs from 'node:fs';
import path from 'node:path';
import parser from '@babel/parser';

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

    function isLocalModule(importPath) {
        return importPath.startsWith('.');
    }

    function isNodeBuiltin(importPath) {
        return NODE_BUILTINS.has(importPath) || importPath.startsWith('node:');
    }

    function addOrUpdateModule(moduleType, modulePath, importedByPath) {
        const existingModule = modules.find(m => m.path === modulePath);
        if (existingModule) {
            if(!existingModule.importedBy.includes(importedByPath)){
                existingModule.importedBy.push(importedByPath);
            }
        } else {
            modules.push({
                type: moduleType,
                path: modulePath,
                importedBy: [importedByPath]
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

        ast.program.body.forEach(node => {
            if (node.type === 'ImportDeclaration') {
                const importPath = node.source.value;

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
            }
        });
    }

    extractImports(file);

    const baseDir = path.dirname(file);
    const allModules = modules.map(mod => ({
        type: mod.type,
        path: mod.type === "local" ? path.relative(baseDir, mod.path) : mod.path,
        importedBy: mod.importedBy.map(u => path.relative(baseDir, u))
    }));
    
    return {
        modules: allModules
    }
}