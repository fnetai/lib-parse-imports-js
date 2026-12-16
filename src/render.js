// Pure presentation helpers for the analysis result produced by the default
// export of this library. They never re-parse anything — they only transform
// the already-computed result object into a human/visual representation.
//
// The result object shape (see ./index.js): { all, unreferenced, unnecessary,
// required, entry }. `all[0]` (and `entry`) is the entry module.

function deadPathSet(result) {
    const dead = new Set();
    for (const m of result.unreferenced || []) dead.add(m.path);
    for (const m of result.unnecessary || []) dead.add(m.path);
    return dead;
}

function entryPath(result) {
    return result.entry || (result.all && result.all[0] && result.all[0].path);
}

// Build importer -> [{ path, used }] adjacency from the importedBy edges.
function buildChildren(all) {
    const children = new Map();
    for (const mod of all) {
        for (const imp of mod.importedBy) {
            if (!children.has(imp.path)) children.set(imp.path, []);
            children.get(imp.path).push({ path: mod.path, used: imp.used });
        }
    }
    return children;
}

/**
 * Render the dependency graph as a Mermaid `flowchart`.
 * - node colour encodes type (local / npm / node) and the entry point
 * - dead (unreferenced / unnecessary) modules get a red dashed border
 * - unused imports are drawn as red dashed edges
 * - require()/dynamic import() targets are drawn as dotted edges
 */
export function renderMermaid(result) {
    const all = (result && result.all) || [];
    if (!all.length) return 'flowchart LR\n  empty["(no modules)"]';

    const entry = entryPath(result);
    const dead = deadPathSet(result);

    // Collect every node (modules + any importer that references them).
    const meta = new Map(); // path -> { type, usesJSX, dead, entry }
    const setMeta = (p, m) => { if (!meta.has(p)) meta.set(p, m); };
    for (const mod of all) {
        setMeta(mod.path, { type: mod.type, usesJSX: mod.usesJSX, dead: dead.has(mod.path), entry: mod.path === entry });
    }
    for (const mod of all) {
        for (const imp of mod.importedBy) {
            setMeta(imp.path, { type: 'local', usesJSX: false, dead: false, entry: imp.path === entry });
        }
    }

    // Stable sequential ids avoid having to sanitise arbitrary file paths.
    const ids = new Map();
    let n = 0;
    const idFor = (p) => { if (!ids.has(p)) ids.set(p, `n${n++}`); return ids.get(p); };

    const lines = ['flowchart LR'];

    // Node declarations.
    for (const [p, m] of meta) {
        const label = `${p}${m.usesJSX ? ' ⟨jsx⟩' : ''}`.replace(/"/g, "'");
        lines.push(`  ${idFor(p)}["${label}"]`);
    }
    lines.push('');

    // Edges (importer --> imported) + collect indices that need recolouring.
    const redLinks = [];
    let linkIndex = 0;
    for (const mod of all) {
        for (const imp of mod.importedBy) {
            const from = idFor(imp.path);
            const to = idFor(mod.path);
            // A module reached via require()/dynamic import() is legitimately
            // loaded, so its edge is dotted "dynamic" rather than red "unused"
            // even though the static analysis marks the edge used=false.
            if (mod.usedByRequireOrDynamicImport) {
                lines.push(`  ${from} -. dynamic .-> ${to}`);
            } else if (imp.used === false) {
                lines.push(`  ${from} -. unused .-> ${to}`);
                redLinks.push(linkIndex);
            } else {
                lines.push(`  ${from} --> ${to}`);
            }
            linkIndex++;
        }
    }
    lines.push('');

    // Class assignment — one resolved class per node (dead > entry > type).
    for (const [p, m] of meta) {
        const cls = m.dead ? 'dead' : m.entry ? 'entry' : m.type;
        lines.push(`  class ${idFor(p)} ${cls}`);
    }

    lines.push('');
    lines.push('  classDef entry fill:#dbeafe,stroke:#2563eb,stroke-width:2px');
    lines.push('  classDef local fill:#dcfce7,stroke:#16a34a');
    lines.push('  classDef npm   fill:#ede9fe,stroke:#7c3aed');
    lines.push('  classDef node  fill:#fef9c3,stroke:#ca8a04');
    lines.push('  classDef bun   fill:#fef3c7,stroke:#d97706');
    lines.push('  classDef dead  fill:#fee2e2,stroke:#dc2626,stroke-dasharray:5 5');

    if (redLinks.length) {
        lines.push(`  linkStyle ${redLinks.join(',')} stroke:#dc2626,color:#dc2626`);
    }

    return lines.join('\n');
}

// --- shared helpers for the DOT renderer -------------------------------------

const baseOf = (p) => p.split(/[\\/]/).pop();
const dirOf = (p) => {
    const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    return i === -1 ? '.' : p.slice(0, i);
};
const dotEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// Which cluster a node belongs to (null = top level, no cluster).
function clusterOf(p, type) {
    if (type === 'npm') return { key: 'npm', label: 'npm' };
    if (type === 'node') return { key: 'node', label: 'node builtins' };
    if (type === 'bun') return { key: 'bun', label: 'bun builtins' };
    const d = dirOf(p);
    if (d === '.') return null;
    return { key: `dir:${d}`, label: d };
}

/**
 * Render the dependency graph as Graphviz DOT. Unlike Mermaid, this scales to
 * large codebases: local files are grouped into `subgraph cluster_*` blocks by
 * directory (and npm / node builtins into their own clusters), so a big repo
 * reads as cluster-to-cluster structure instead of a flat hairball. Render with
 * e.g. `dot -Tsvg` or, for very large graphs, `sfdp -Tsvg`.
 */
export function renderDot(result) {
    const all = (result && result.all) || [];
    if (!all.length) return 'digraph deps {\n  empty [label="(no modules)"];\n}';

    const entry = entryPath(result);
    const dead = deadPathSet(result);

    // Node metadata (modules + any importer referenced by an edge).
    const meta = new Map(); // path -> { type, usesJSX, dead, entry }
    const setMeta = (p, m) => { if (!meta.has(p)) meta.set(p, m); };
    for (const mod of all) {
        setMeta(mod.path, { type: mod.type, usesJSX: mod.usesJSX, dead: dead.has(mod.path), entry: mod.path === entry });
    }
    for (const mod of all) {
        for (const imp of mod.importedBy) {
            setMeta(imp.path, { type: 'local', usesJSX: false, dead: false, entry: imp.path === entry });
        }
    }

    const ids = new Map();
    let n = 0;
    const idFor = (p) => { if (!ids.has(p)) ids.set(p, `n${n++}`); return ids.get(p); };

    const nodeAttrs = (p, m) => {
        // Clustered local files show just the basename (the cluster supplies the
        // directory); npm/node/root nodes show the full identifier.
        const clustered = m.type === 'local' && dirOf(p) !== '.';
        const label = m.type === 'local' ? (clustered ? baseOf(p) : p) : p;
        const attrs = [`label="${dotEscape(label)}${m.usesJSX ? ' (jsx)' : ''}"`];
        if (m.dead) attrs.push('fillcolor="#fee2e2"', 'color="#dc2626"', 'style="filled,rounded,dashed"');
        else if (m.entry) attrs.push('fillcolor="#dbeafe"', 'color="#2563eb"', 'penwidth=2');
        else if (m.type === 'npm') attrs.push('fillcolor="#ede9fe"', 'color="#7c3aed"');
        else if (m.type === 'node') attrs.push('fillcolor="#fef9c3"', 'color="#ca8a04"');
        else if (m.type === 'bun') attrs.push('fillcolor="#fef3c7"', 'color="#d97706"');
        else attrs.push('fillcolor="#dcfce7"', 'color="#16a34a"');
        return attrs.join(' ');
    };

    // Partition nodes into clusters / top level.
    const clusters = new Map(); // key -> { label, paths: [] }
    const topLevel = [];
    for (const [p, m] of meta) {
        const c = clusterOf(p, m.type);
        if (!c) { topLevel.push(p); continue; }
        if (!clusters.has(c.key)) clusters.set(c.key, { label: c.label, paths: [] });
        clusters.get(c.key).paths.push(p);
    }

    const lines = ['digraph deps {'];
    lines.push('  rankdir=LR;');
    lines.push('  node [shape=box style="filled,rounded" fontname="sans-serif" fontsize=10];');
    lines.push('  edge [fontname="sans-serif" fontsize=9 color="#94a3b8"];');
    lines.push('');

    for (const p of topLevel) {
        lines.push(`  ${idFor(p)} [${nodeAttrs(p, meta.get(p))}];`);
    }

    let ci = 0;
    for (const { label, paths } of clusters.values()) {
        lines.push('');
        lines.push(`  subgraph "cluster_${ci++}" {`);
        lines.push(`    label="${dotEscape(label)}"; style="rounded"; color="#cbd5e1"; fontsize=11;`);
        for (const p of paths) {
            lines.push(`    ${idFor(p)} [${nodeAttrs(p, meta.get(p))}];`);
        }
        lines.push('  }');
    }

    lines.push('');
    for (const mod of all) {
        for (const imp of mod.importedBy) {
            const from = idFor(imp.path);
            const to = idFor(mod.path);
            if (mod.usedByRequireOrDynamicImport) {
                lines.push(`  ${from} -> ${to} [style=dotted label="dynamic"];`);
            } else if (imp.used === false) {
                lines.push(`  ${from} -> ${to} [style=dashed color="#dc2626" label="unused"];`);
            } else {
                lines.push(`  ${from} -> ${to};`);
            }
        }
    }

    lines.push('}');
    return lines.join('\n');
}

/**
 * Render the dependency graph as an ASCII tree rooted at the entry point.
 * Shared dependencies are printed in full once; later occurrences are marked
 * with ↺ to keep the output finite on cyclic / diamond graphs.
 */
export function renderTree(result) {
    const all = (result && result.all) || [];
    const entry = entryPath(result);
    if (!entry) return '(no modules)';

    const meta = new Map();
    for (const mod of all) meta.set(mod.path, mod);
    const children = buildChildren(all);
    const dead = deadPathSet(result);

    const lines = [];
    const visited = new Set();

    const typeTag = (type) => (type === 'npm' ? '📦 ' : (type === 'node' || type === 'bun') ? '⚙️  ' : '');

    function walk(p, prefix, connector, edgeUsed) {
        const m = meta.get(p) || { type: 'local', usedByRequireOrDynamicImport: false };
        const flags = [];
        if (m.usedByRequireOrDynamicImport) flags.push('dynamic');
        else if (edgeUsed === false) flags.push('unused-import');
        if (dead.has(p)) flags.push('dead');
        const flagStr = flags.length ? `  (${flags.join(', ')})` : '';

        const seen = visited.has(p);
        const cycleMark = seen && (children.get(p) || []).length ? ' ↺' : '';
        lines.push(`${prefix}${connector}${typeTag(m.type)}${p}${flagStr}${cycleMark}`);

        if (seen) return;
        visited.add(p);

        const kids = children.get(p) || [];
        kids.forEach((c, i) => {
            const last = i === kids.length - 1;
            const childPrefix = connector === '' ? '' : prefix + (connector.startsWith('└') ? '   ' : '│  ');
            walk(c.path, childPrefix, last ? '└─ ' : '├─ ', c.used);
        });
    }

    walk(entry, '', '', true);
    return lines.join('\n');
}
