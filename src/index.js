"use strict";

import fs from 'node:fs';
import parser from '@babel/parser';

export default ({
    file
}) => {
    const content = fs.readFileSync(file, 'utf8');
    const ast = parser.parse(content, {
        sourceType: "module",
        plugins: ["jsx", "typescript", "dynamicImport"]
    });

    const modules = [];
    ast.program.body.forEach(node => {
        if (node.type === 'ImportDeclaration') {
            modules.push(node.source.value);
        }
    });

    return {
        modules
    }
}