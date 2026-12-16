import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import parser from '@babel/parser';
import _traverse from '@babel/traverse';
const traverse = _traverse.default || _traverse;
import parseNpmPath from "@flownet/lib-parse-npm-path";
import resolveNodePath from "@flownet/lib-node-path-resolve";
import { renderMermaid, renderTree, renderDot } from "./render.js";

export { renderMermaid, renderTree, renderDot } from "./render.js";

export default async ({ file, recursive = false, verbose = false, format = "json", output = null }) => {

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

    // Derive the Node.js built-in list from node:module, excluding Bun-specific
    // built-ins (classified as 'bun' below) and npm packages that Bun shims into
    // builtinModules (`ws`, `undici`), so classification is identical under both
    // Node.js and Bun.
    const BUN_NPM_SHIMS = new Set(['ws', 'undici']);
    const realNodeBuiltins = builtinModules.filter(
        m => m !== 'bun' && !m.startsWith('bun:') && !BUN_NPM_SHIMS.has(m)
    );
    const NODE_BUILTINS = new Set([
        ...realNodeBuiltins,
        ...realNodeBuiltins.map(m => (m.startsWith('node:') ? m : `node:${m}`)),
    ]);

    const modules = [];
    const parsedFiles = new Set();
    const allImportedItems = {};

    // Indexes to keep usage marking O(1) instead of scanning every module on
    // every identifier (was O(identifiers x modules x importedBy)).
    const modulesByPath = new Map();                  // path -> module
    const importedByIndex = new Map();                // importingFile -> (name -> [importedBy records])

    // Function to determine if the path is a local module
    function isLocalModule(importPath) {
        return importPath.startsWith('.');
    }

    // Function to determine if the path is a Node.js built-in module
    function isNodeBuiltin(importPath) {
        return NODE_BUILTINS.has(importPath) || importPath.startsWith('node:');
    }

    // Function to determine if the path is a Bun built-in module
    function isBunBuiltin(importPath) {
        return importPath === 'bun' || importPath.startsWith('bun:');
    }

    // Mark an imported item as used
    function markAsUsed(name, filePath) {
        const byName = importedByIndex.get(filePath);
        if (!byName) return;
        const records = byName.get(name);
        if (!records) return;
        for (const imp of records) imp.used = true;
    }

    // Mark a module (by path) as pulled in through require()/dynamic import()
    function markUsedByRequireOrDynamicImport(modulePath) {
        const module = modulesByPath.get(modulePath);
        if (module) module.usedByRequireOrDynamicImport = true;
    }

    // Find or add a module in the modules array
    function findOrAddModule(moduleType, modulePath, importedByPath, specifiers) {
        let module = modulesByPath.get(modulePath);
        if (!module) {
            module = {
                type: moduleType,
                path: modulePath,
                importedBy: [],
                usesJSX: false,
                usedByRequireOrDynamicImport: false, // Added field to track usage by require() or dynamic import
            };
            modules.push(module);
            modulesByPath.set(modulePath, module);
        }
        const record = {
            path: importedByPath,
            used: false,
            specifiers: specifiers
        };
        module.importedBy.push(record);

        // Register every specifier so markAsUsed can find this record in O(1).
        let byName = importedByIndex.get(importedByPath);
        if (!byName) {
            byName = new Map();
            importedByIndex.set(importedByPath, byName);
        }
        for (const name of specifiers) {
            let records = byName.get(name);
            if (!records) byName.set(name, records = []);
            records.push(record);
        }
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
            const entryModule = {
                type: 'local',
                path: filePath,
                importedBy: [],
                usesJSX: false,
                usedByRequireOrDynamicImport: false, // Defaulting to false
            };
            modules.push(entryModule);
            modulesByPath.set(filePath, entryModule);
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
                plugins: [
                    "jsx", "typescript", "dynamicImport",
                    "decorators", "decoratorAutoAccessors",
                    "importAttributes", "explicitResourceManagement", "exportDefaultFrom"
                ]
            });
            log(`Successfully parsed AST for: ${filePath}`);
        } catch (error) {
            log(`Error parsing file: ${filePath}`, error.message);
            return;
        }

        // Shared handling for a single module reference (static import,
        // require() or dynamic import()) discovered inside `filePath`.
        function handleReference(importPath, specifiers, { source }) {
            if (isLocalModule(importPath)) {
                const absoluteImportPath = resolveNodePath({ path: path.resolve(path.dirname(filePath), importPath), extensions });
                if (!absoluteImportPath) {
                    log(`Could not resolve local module from ${source}: ${importPath} from ${filePath}`);
                    return;
                }
                log(`Resolved local module from ${source}: ${importPath} -> ${absoluteImportPath}`);

                findOrAddModule('local', absoluteImportPath, filePath, specifiers);
                if (source !== 'import') markUsedByRequireOrDynamicImport(absoluteImportPath);
                if (recursive) {
                    log(`Recursively analyzing from ${source}: ${absoluteImportPath}`);
                    extractImports(absoluteImportPath);
                }
            } else {
                const moduleType = isNodeBuiltin(importPath)
                    ? "node"
                    : isBunBuiltin(importPath)
                        ? "bun"
                        : "npm";
                log(`Found ${moduleType} module from ${source}: ${importPath}`);
                findOrAddModule(moduleType, importPath, filePath, specifiers);
                if (source !== 'import') markUsedByRequireOrDynamicImport(importPath);
            }
        }

        traverse(ast, {
            ImportDeclaration(npath) {
                const node = npath.node;
                const importPath = node.source.value;
                log(`Found import: "${importPath}" in ${filePath}`);

                const specifiers = node.specifiers.map(specifier => specifier.local.name);
                log(`Import specifiers: [${specifiers.join(', ')}]`);

                node.specifiers.forEach(specifier => {
                    allImportedItems[specifier.local.name] = filePath;
                });

                handleReference(importPath, specifiers, { source: 'import' });
            },
            CallExpression(npath) {
                const node = npath.node;

                // Handle require() calls
                if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
                    const args = node.arguments;
                    if (args.length === 1 && args[0].type === 'StringLiteral') {
                        log(`Found require(): "${args[0].value}" in ${filePath}`);
                        handleReference(args[0].value, [], { source: 'require()' });
                    }
                }

                // Handle dynamic import() calls
                else if (node.callee.type === 'Import') {
                    const args = node.arguments;
                    if (args.length === 1 && args[0].type === 'StringLiteral') {
                        log(`Found dynamic import(): "${args[0].value}" in ${filePath}`);
                        handleReference(args[0].value, [], { source: 'dynamic import()' });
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
                const moduleForCurrentFile = modulesByPath.get(filePath);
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
        // The entry point is never "imported by" anything, so exclude it from
        // the unreferenced list instead of always flagging it.
        if (mod.path === entryPoint) return false;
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
        if (mod.type !== 'local') {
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

    const result = {
        all: modulesInfo,
        unreferenced: unreferencedModules,
        unnecessary: unnecessary,
        required: requiredModules,
    };

    // `json` (default) returns the structured object byte-for-byte unchanged so
    // existing callers keep working. Other formats are presentation-only
    // strings; the renderers derive the entry point from `all[0]`.
    const rendered =
        format === "mermaid" ? renderMermaid(result) :
        format === "tree" ? renderTree(result) :
        format === "dot" ? renderDot(result) :
        result;

    // When `output` is given, persist to that file and return a short
    // confirmation instead of dumping the whole payload to stdout. Without it,
    // behaviour is exactly as before (return the object / string).
    if (output) {
        const content = typeof rendered === "string" ? rendered : JSON.stringify(rendered, null, 2);
        const target = path.resolve(output);
        try {
            fs.writeFileSync(target, content, "utf8");
        } catch (error) {
            log(`Failed to write output: ${target}`, error.message);
            return { error: `Failed to write output to ${target}: ${error.message}` };
        }
        log(`Wrote ${content.length} bytes (${format}) to ${target}`);
        return `Wrote ${format} output to ${target}`;
    }

    return rendered;
}