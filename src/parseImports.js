"use strict";
import fs from 'node:fs';
import npath from 'node:path';
import babelParser from '@babel/parser';
import traverse from '@babel/traverse';

const nodeBuiltins = new Set([
    "assert", "buffer", "child_process", "crypto", "dns", "events", "fs",
    "http", "https", "net", "os", "path", "querystring", "stream", "string_decoder",
    "url", "util", "vm", "zlib",
]);

function classifyImportSource(source) {
    if (source.startsWith("./") || source.startsWith("../")) {
        return "local";
    } else if (nodeBuiltins.has(source) || source.startsWith("node:")) {
        return "node";
    } else {
        return "npm";
    }
}

export default function checkUnusedImports(file, recursive = false, visitedFiles = new Set()) {
    if (visitedFiles.has(file)) {
        return { usedImports: {}, unusedImports: {} };
    }

    const code = fs.readFileSync(file, "utf-8");
    const ast = babelParser.parse(code, {
        sourceType: "module",
        plugins: ["jsx", "typescript", "dynamicImport"]
    });

    visitedFiles.add(file);

    const imports = {};

    traverse.default(ast, {
        ImportDeclaration(path) {
            const source = path.node.source.value;
            const sourceType = classifyImportSource(source);

            if (!imports[source]) {
                imports[source] = {
                    type: sourceType,
                    specifiers: new Set(),
                    used: new Set()
                };
            }

            path.node.specifiers.forEach(specifier => {
                if (specifier.type === "ImportSpecifier") {
                    imports[source].specifiers.add(specifier.imported.name);
                } else if (specifier.type === "ImportDefaultSpecifier") {
                    imports[source].specifiers.add(specifier.local.name);
                } else if (specifier.type === "ImportNamespaceSpecifier") {
                    imports[source].specifiers.add('*');  // Represent the entire namespace
                }
            });

            if (recursive && sourceType === "local") {
                const relativePath = npath.join(npath.dirname(file), source);
                const absolutePath = npath.resolve(relativePath);
                const childResult = checkUnusedImports(absolutePath, recursive, visitedFiles);

                for (const key in childResult.usedImports) {
                    imports[key] = (imports[key] || { specifiers: new Set(), used: new Set() });
                    childResult.usedImports[key].forEach(specifier => imports[key].used.add(specifier));
                }

                for (const key in childResult.unusedImports) {
                    if (!imports[key]) {
                        imports[key] = { specifiers: new Set(), used: new Set() };
                        childResult.unusedImports[key].forEach(specifier => imports[key].specifiers.add(specifier));
                    }
                }
            }
        },
        CallExpression(path) {
            const { callee } = path.node;
            if (callee.name) {
                markAsUsed(callee.name);
            }
        },
        Identifier(path) {
            const parentType = path.parent.type;
            if (["VariableDeclarator", "ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(parentType)) {
                return;
            }

            markAsUsed(path.node.name);
        }
    });

    function markAsUsed(name) {
        for (const source in imports) {
            if (imports[source].specifiers.has(name) || imports[source].specifiers.has('*')) {
                imports[source].used.add(name);
            }
        }
    }

    const result = { usedImports: {}, unusedImports: {} };

    for (const source in imports) {
        if (imports[source].used.size === 0) {
            result.unusedImports[source] = Array.from(imports[source].specifiers);
        } else {
            result.usedImports[source] = Array.from(imports[source].used);
        }
    }

    return result;
}