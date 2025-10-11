import fs from 'node:fs';
import path from 'node:path';
import parser from '@babel/parser';
// import traverse from '@babel/traverse';
import parseNpmPath from "@flownet/lib-parse-npm-path";
import resolveNodePath from "@flownet/lib-node-path-resolve";

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const traverse = require('@babel/traverse').default;

export default async ({ file, recursive = false, verbose = false }) => {

    // Verbose logging function
    const log = (message, ...args) => {
        if (verbose) {
            console.log(`[VERBOSE] ${message}`, ...args);
        }
    };

    const extensions = ['js', 'jsx', 'mjs', 'ts', 'tsx'];

    log(`Starting analysis with options: file="${file}", recursive=${recursive}, verbose=${verbose}`);

    // Using the resolveNodePath function here to get the correct file path
    const originalFile = file;
    file = resolveNodePath({ path: file, extensions });

    if (!file) {
        log(`Error: File not found - ${originalFile}`);
        return {
            error: `File ${originalFile} does not exist`,
            all: [],
            unreferenced: [],
            unnecessary: [],
            required: [],
        };
    }

    log(`Resolved entry file: ${originalFile} -> ${file}`);

    const NODE_BUILTINS = new Set([
        'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram',
        'dns', 'domain', 'events', 'fs', 'http', 'https', 'net', 'os',
        'path', 'punycode', 'querystring', 'readline', 'repl', 'stream',
        'string_decoder', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'zlib'
    ]);

    const modules = [];
    const parsedFiles = new Set();
    const allImportedItems = {};

    // Function to determine if the path is a local module
    function isLocalModule(importPath) {
        return importPath.startsWith('.');
    }

    // Function to determine if the path is a Node.js built-in module
    function isNodeBuiltin(importPath) {
        return NODE_BUILTINS.has(importPath) || importPath.startsWith('node:');
    }

    // Mark an imported item as used
    function markAsUsed(name, filePath) {
        modules.forEach(mod => {
            mod.importedBy.forEach(imp => {
                if (imp.path === filePath && imp.specifiers.includes(name)) {
                    imp.used = true;
                }
            });
        });
    }

    // Find or add a module in the modules array
    function findOrAddModule(moduleType, modulePath, importedByPath, specifiers) {
        let module = modules.find(m => m.path === modulePath);
        if (!module) {
            module = {
                type: moduleType,
                path: modulePath,
                importedBy: [],
                usesJSX: false,
                usedByRequireOrDynamicImport: false, // Added field to track usage by require() or dynamic import
            };
            modules.push(module);
        }
        module.importedBy.push({
            path: importedByPath,
            used: false,
            specifiers: specifiers
        });
    }

    // Main function to extract imports from the file
    function extractImports(filePath) {
        if (parsedFiles.has(filePath)) {
            log(`Skipping already parsed file: ${filePath}`);
            return;
        }

        log(`Parsing file: ${filePath}`);
        parsedFiles.add(filePath);

        // Add the entry file to the module list
        if (filePath === file) {
            log(`Adding entry file to modules: ${filePath}`);
            modules.push({
                type: 'local',
                path: filePath,
                importedBy: [],
                usesJSX: false,
                usedByRequireOrDynamicImport: false, // Defaulting to false
            });
        }

        let content, ast;
        try {
            content = fs.readFileSync(filePath, 'utf8');
            log(`Successfully read file content: ${filePath} (${content.length} characters)`);
        } catch (error) {
            log(`Error reading file: ${filePath}`, error.message);
            return;
        }

        try {
            ast = parser.parse(content, {
                sourceType: "unambiguous",
                plugins: ["jsx", "typescript", "dynamicImport", "decorators","decoratorAutoAccessors"]
            });
            log(`Successfully parsed AST for: ${filePath}`);
        } catch (error) {
            log(`Error parsing file: ${filePath}`, error.message);
            return;
        }

        traverse(ast, {
            ImportDeclaration(npath) {
                const node = npath.node;
                let importPath = node.source.value;
                log(`Found import: "${importPath}" in ${filePath}`);


                // // Check if importPath starts with 'node:' and remove prefix if necessary
                // if (importPath.startsWith('node:')) {
                //     importPath = importPath.slice(5);
                // }

                const specifiers = node.specifiers.map(specifier => specifier.local.name);
                log(`Import specifiers: [${specifiers.join(', ')}]`);

                node.specifiers.forEach(specifier => {
                    if (specifier.type === 'ImportDefaultSpecifier' || specifier.type === 'ImportSpecifier') {
                        allImportedItems[specifier.local.name] = filePath;
                    }
                });

                if (isLocalModule(importPath)) {
                    let absoluteImportPath = resolveNodePath({ path: path.resolve(path.dirname(filePath), importPath), extensions });
                    if (!absoluteImportPath) {
                        log(`Could not resolve local module: ${importPath} from ${filePath}`);
                        return;
                    }
                    log(`Resolved local module: ${importPath} -> ${absoluteImportPath}`);

                    findOrAddModule('local', absoluteImportPath, filePath, specifiers);
                    if (recursive) {
                        log(`Recursively analyzing: ${absoluteImportPath}`);
                        extractImports(absoluteImportPath);
                    }
                } else {
                    const moduleType = isNodeBuiltin(importPath) ? "node" : "npm";
                    log(`Found ${moduleType} module: ${importPath}`);
                    findOrAddModule(moduleType, importPath, filePath, specifiers);
                }

            },
            CallExpression(npath) {
                const node = npath.node;

                // Handle require() calls
                if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
                    const args = node.arguments;
                    if (args.length === 1 && args[0].type === 'StringLiteral') {
                        let importPath = args[0].value;
                        log(`Found require(): "${importPath}" in ${filePath}`);

                        // // Check if importPath starts with 'node:' and remove prefix if necessary
                        // if (importPath.startsWith('node:')) {
                        //     importPath = importPath.slice(5);
                        // }

                        const specifiers = []; // For require(), we may not have specifiers

                        if (isLocalModule(importPath)) {
                            let absoluteImportPath = resolveNodePath({ path: path.resolve(path.dirname(filePath), importPath), extensions });
                            if (!absoluteImportPath) {
                                log(`Could not resolve local module from require(): ${importPath} from ${filePath}`);
                                return;
                            }
                            log(`Resolved local module from require(): ${importPath} -> ${absoluteImportPath}`);

                            findOrAddModule('local', absoluteImportPath, filePath, specifiers);
                            // Mark the module as used by require()
                            modules.forEach(mod => {
                                if (mod.path === absoluteImportPath) {
                                    mod.usedByRequireOrDynamicImport = true;
                                }
                            });
                            if (recursive) {
                                log(`Recursively analyzing from require(): ${absoluteImportPath}`);
                                extractImports(absoluteImportPath);
                            }
                        } else {
                            const moduleType = isNodeBuiltin(importPath) ? "node" : "npm";
                            log(`Found ${moduleType} module from require(): ${importPath}`);
                            findOrAddModule(moduleType, importPath, filePath, specifiers);
                            // Mark the module as used by require()
                            modules.forEach(mod => {
                                if (mod.path === importPath) {
                                    mod.usedByRequireOrDynamicImport = true;
                                }
                            });
                        }
                    }
                }

                // Handle dynamic import() calls
                else if (node.callee.type === 'Import') {
                    const args = node.arguments;
                    if (args.length === 1 && args[0].type === 'StringLiteral') {
                        let importPath = args[0].value;
                        log(`Found dynamic import(): "${importPath}" in ${filePath}`);

                        // // Check if importPath starts with 'node:' and remove prefix if necessary
                        // if (importPath.startsWith('node:')) {
                        //     importPath = importPath.slice(5);
                        // }

                        const specifiers = []; // Dynamic imports have no specifiers

                        if (isLocalModule(importPath)) {
                            let absoluteImportPath = resolveNodePath({ path: path.resolve(path.dirname(filePath), importPath), extensions });
                            if (!absoluteImportPath) {
                                log(`Could not resolve local module from dynamic import(): ${importPath} from ${filePath}`);
                                return;
                            }
                            log(`Resolved local module from dynamic import(): ${importPath} -> ${absoluteImportPath}`);

                            findOrAddModule('local', absoluteImportPath, filePath, specifiers);
                            // Mark the module as used by dynamic import
                            modules.forEach(mod => {
                                if (mod.path === absoluteImportPath) {
                                    mod.usedByRequireOrDynamicImport = true;
                                }
                            });
                            if (recursive) {
                                log(`Recursively analyzing from dynamic import(): ${absoluteImportPath}`);
                                extractImports(absoluteImportPath);
                            }
                        } else {
                            const moduleType = isNodeBuiltin(importPath) ? "node" : "npm";
                            log(`Found ${moduleType} module from dynamic import(): ${importPath}`);
                            findOrAddModule(moduleType, importPath, filePath, specifiers);
                            // Mark the module as used by dynamic import
                            modules.forEach(mod => {
                                if (mod.path === importPath) {
                                    mod.usedByRequireOrDynamicImport = true;
                                }
                            });
                        }
                    }
                } else {
                    // Mark used identifiers
                    const { callee } = node;
                    if (callee.name) {
                        markAsUsed(callee.name, filePath);
                    }
                }
            },
            ExportNamedDeclaration(npath) {
                const node = npath.node;
                let exportPath = node.source && node.source.value;

                if (exportPath) {
                    if (isLocalModule(exportPath)) {
                        let absoluteExportPath = resolveNodePath({ path: path.resolve(path.dirname(filePath), exportPath), extensions });
                        if (!absoluteExportPath) return;

                        findOrAddModule('local', absoluteExportPath, filePath, []);
                        if (recursive) {
                            extractImports(absoluteExportPath);
                        }
                    }
                }
            },
            ExportAllDeclaration(npath) {
                const node = npath.node;
                let exportPath = node.source && node.source.value;

                if (exportPath) {
                    if (isLocalModule(exportPath)) {
                        let absoluteExportPath = resolveNodePath({ path: path.resolve(path.dirname(filePath), exportPath), extensions });
                        if (!absoluteExportPath) return;

                        findOrAddModule('local', absoluteExportPath, filePath, []);
                        if (recursive) {
                            extractImports(absoluteExportPath);
                        }
                    }
                }
            },
            Identifier(npath) {
                const parentType = npath.parent.type;
                if (["VariableDeclarator", "ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(parentType)) {
                    return;
                }
                markAsUsed(npath.node.name, filePath);
            },
            JSXIdentifier(npath) {
                const componentName = npath.node.name;
                if (allImportedItems[componentName]) {
                    markAsUsed(componentName, allImportedItems[componentName]);
                }

                // Mark the current file as using JSX
                const moduleForCurrentFile = modules.find(m => m.path === filePath);
                if (moduleForCurrentFile) {
                    moduleForCurrentFile.usesJSX = true;
                }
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
        }),
        usesJSX: mod.usesJSX,
        usedByRequireOrDynamicImport: mod.usedByRequireOrDynamicImport // This field is now included in the output
    }));

    const unreferencedModules = modulesInfo.filter(mod => {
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

        // Exclude the entry point from the unnecessary modules list
        if (node !== entry && !result.includes(node)) {
            const isUsedByEntryPoint = modulesInfo.some(mod =>
                mod.path === node && mod.importedBy.some(imp => imp.path === entry && imp.used)
            );
            if (!isUsedByEntryPoint) {
                result.push(node);
            }
        }
    }

    const dependencyGraph = {};
    modulesInfo.forEach(mod => {
        if (mod.type === "local") {
            dependencyGraph[mod.path] = mod.importedBy.map(i => i.path);
        } else if (mod.type === "npm") {
            const { package: packageName, subpath } = parseNpmPath({ path: mod.path });
            mod.package = packageName;
            mod.subpath = subpath;
        }
    });

    const visited = new Set();

    let unnecessary = [];

    unreferencedModules.forEach(mod => {
        if (mod.type === 'npm' || mod.type === 'node') {
            unnecessary.push(mod.path);
        } else {
            dfs(mod.path, visited, dependencyGraph, unnecessary, entryPoint);
        }
    });

    unnecessary = unnecessary.map(modPath => modulesInfo.find(mod => mod.path === modPath));

    const requiredModules = modulesInfo.filter(mod => !unnecessary.includes(mod));

    // Summary logging
    log(`Analysis complete!`);
    log(`Total modules found: ${modulesInfo.length}`);
    log(`Unreferenced modules: ${unreferencedModules.length}`);
    log(`Unnecessary modules: ${unnecessary.length}`);
    log(`Required modules: ${requiredModules.length}`);
    log(`Files parsed: ${parsedFiles.size}`);

    return {
        all: modulesInfo,
        unreferenced: unreferencedModules,
        unnecessary: unnecessary,
        required: requiredModules,
    };
}