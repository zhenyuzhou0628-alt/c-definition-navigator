'use strict';

const { parseXml, readField } = require('./xml');
const { IncludeLookup } = require('./includes');

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const xmlElements = new Set(['SW-SYSTEMCONST', 'SW-SYSTEM-CONSTANT', 'SYSTEM-CONSTANT', 'CONSTANT-SPECIFICATION']);
const valueFields = [
    'VALUE',
    '@value',
    'DEFAULT-VALUE',
    'VALUE-SPEC/NUMERICAL-VALUE-SPECIFICATION/VALUE',
    'VALUE-SPEC/TEXT-VALUE-SPECIFICATION/VALUE',
    'VALUE-SPEC/APPLICATION-VALUE-SPECIFICATION/SW-VALUE-CONT/SW-VALUES-PHYS/V',
];

function firstField(node, paths) {
    for (const path of paths) {
        const field = readField(node, path);
        if (field && field.text !== '') {
            return field;
        }
    }
}

function xmlDefinitions(text, rules) {
    const definitions = [];
    const assignments = [];
    const sets = [];
    const runnables = [];
    const todo = [{ node: parseXml(text), packages: [], owners: [], set: undefined }];
    const rulesByElement = new Map(rules.map(rule => [rule.element, rule]));

    while (todo.length) {
        let { node, packages, owners, set } = todo.pop();
        if (node.name === 'AR-PACKAGE') {
            const name = readField(node, 'SHORT-NAME')?.text;
            if (name) {
                packages = [...packages, name];
            }
        }
        if (/-(?:SW-COMPONENT-TYPE|INTERNAL-BEHAVIOR)$/.test(node.name) || node.name === 'SWC-INTERNAL-BEHAVIOR') {
            const name = readField(node, 'SHORT-NAME')?.text;
            if (name) owners = [...owners, name];
        }
        if (node.name === 'RUNNABLE-ENTITY') {
            const name = readField(node, 'SHORT-NAME');
            const symbol = readField(node, 'SYMBOL');
            if (name?.text && identifier.test(symbol?.text ?? '')) {
                runnables.push({
                    name: symbol.text, shortName: name.text, shortOffset: name.offset,
                    path: '/' + [...packages, ...owners, name.text].join('/'),
                    offset: symbol.offset, selectionLength: symbol.text.length, source: 'ARXML Runnable',
                });
            }
        }
        if (node.name === 'SW-SYSTEMCONSTANT-VALUE-SET') {
            const name = readField(node, 'SHORT-NAME')?.text;
            if (name) {
                set = '/' + [...packages, name].join('/');
                sets.push(set);
            }
        }
        if (node.name === 'SW-SYSTEMCONST-VALUE') {
            const ref = readField(node, 'SW-SYSTEMCONST-REF')?.text;
            const value = readField(node, 'VALUE');
            if (set && ref?.startsWith('/') && value?.text) {
                assignments.push({ ref, set, value: value.text, offset: value.offset });
            }
        }
        const rule = rulesByElement.get(node.name);
        if (xmlElements.has(node.name) || rule) {
            const name = rule ? readField(node, rule.name) : firstField(node, ['SHORT-NAME', 'NAME', '@name']);
            const field = rule ? readField(node, rule.value) : firstField(node, valueFields);
            if (name?.text && (rule || identifier.test(name.text))) {
                definitions.push({
                    name: name.text,
                    path: packages.length || node.name === 'SW-SYSTEMCONST'
                        ? '/' + [...packages, name.text].join('/')
                        : undefined,
                    value: field?.text,
                    offset: name.offset,
                    selectionLength: identifier.test(name.text) ? name.text.length : 0,
                    source: 'XML',
                    variantConstant: node.name === 'SW-SYSTEMCONST' || node.name === 'SW-SYSTEM-CONSTANT',
                });
            }
        }
        for (let index = node.children.length - 1; index >= 0; index--) {
            todo.push({ node: node.children[index], packages, owners, set });
        }
    }
    return { definitions, assignments, sets, runnables };
}

function headerDefinitions(text) {
    // Keep offsets after C line splicing and comment removal.
    const logicalText = text.replace(/\\\r?\n/g, match => ' '.repeat(match.length));
    const cleaned = logicalText.replace(
        /("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
        (match, quoted) => quoted ?? match.replace(/[^\r\n]/g, ' '),
    );
    const definitions = [];
    const conditions = [];
    for (const line of cleaned.matchAll(/[^\r\n]+/g)) {
        const directive = /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b(.*)$/.exec(line[0]);
        if (directive) {
            const [, operation, expression] = directive;
            if (operation === 'endif') {
                conditions.pop();
            } else if (operation === 'elif' || operation === 'else') {
                if (conditions.length) {
                    const branch = conditions.at(-1);
                    branch.current = `#${operation}${expression.trim() ? ' ' + expression.trim() : ''}（${branch.first}）`;
                }
            } else {
                const first = `#${operation} ${expression.trim()}`;
                conditions.push({ first, current: first });
            }
            continue;
        }
        const macro = /^(\s*#\s*define\s+)([A-Za-z_]\w*)(.*)$/.exec(line[0]);
        const constant = !macro && /^(\s*(?:[A-Za-z_]\w*\s+)*const\s+(?:[A-Za-z_]\w*\s+)+)([A-Za-z_]\w*)\s*=\s*(\S(?:.*\S)?)\s*;\s*$/.exec(line[0]);
        const match = macro || constant;
        if (!match || (macro && !/^\s+\S/.test(macro[3]))) {
            continue;
        }
        const [, lead, name, expression] = match;
        definitions.push({
            name,
            value: expression.trim(),
            offset: line.index + lead.length,
            selectionLength: name.length,
            source: macro ? '头文件宏' : '头文件 const',
            condition: conditions.map(branch => branch.current).join(' / '),
        });
    }
    return definitions;
}

const nameColumns = new Set(['name', 'symbol', 'symbol name', 'identifier', 'constant', 'constant name', 'system constant', 'system constant name', 'macro', 'macro name', 'short name', '名称', '标识符', '常量名称', '系统常量']);
const valueColumns = ['resolved value', 'effective value', 'generated value', 'current value', 'value', 'constant value', '编译值', '有效值', '取值', '值'];

function decodeHtml(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|apos|quot|nbsp);/gi, (entity, name) => {
        const decoded = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"', nbsp: ' ' }[name.toLowerCase()];
        if (decoded !== undefined) {
            return decoded;
        }
        const codePoint = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    });
}

function cellField(cell) {
    const content = cell.pieces.map(piece => piece.text).join('');
    const pieces = cell.pieces.filter(piece => piece.text.trim());
    const first = pieces[0];
    return {
        text: content.trim(),
        offset: first ? first.offset + first.leading : cell.offset,
        literal: pieces.length === 1 && first.literal,
    };
}

function htmlDefinitions(text) {
    const definitions = [];
    const stack = [];

    function finishRow(table) {
        if (!table.row) {
            return;
        }
        const cells = table.row.map(cellField);
        const labels = cells.map(cell => cell.text.toLowerCase().replace(/[_-]/g, ' ').replace(/\s+/g, ' '));
        const nameIndex = labels.findIndex(label => nameColumns.has(label));
        const valueIndex = valueColumns.map(label => labels.indexOf(label)).find(index => index >= 0);
        if (nameIndex >= 0 && valueIndex !== undefined) {
            table.columns = { nameIndex, valueIndex };
        } else if (table.columns) {
            const name = cells[table.columns.nameIndex];
            const value = cells[table.columns.valueIndex];
            if (name && identifier.test(name.text) && value?.text) {
                definitions.push({
                    name: name.text, value: value.text, offset: name.offset,
                    selectionLength: name.literal ? name.text.length : 0, source: 'HTML 报告',
                });
            }
        }
        table.row = undefined;
    }

    const tokens = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?([a-z][a-z0-9:-]*)(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+/gi;
    for (const match of text.matchAll(tokens)) {
        const token = match[0];
        const tag = match[2]?.toLowerCase();
        const closing = token.startsWith('</');
        if (tag === 'table') {
            if (closing) {
                const table = stack.pop();
                if (table) {
                    finishRow(table);
                }
            } else {
                stack.push({});
            }
            continue;
        }
        const table = stack.at(-1);
        if (!table) {
            continue;
        }
        if (tag === 'tr') {
            finishRow(table);
            if (!closing) {
                table.row = [];
            }
            table.cell = undefined;
        } else if ((tag === 'td' || tag === 'th') && table.row) {
            table.cell = closing ? undefined : { offset: match.index, pieces: [] };
            if (table.cell) {
                table.row.push(table.cell);
            }
        } else if (!token.startsWith('<') && table.cell) {
            const decoded = decodeHtml(token);
            table.cell.pieces.push({
                text: decoded,
                offset: match.index,
                leading: token.length - token.trimStart().length,
                literal: token.trim() === decoded.trim(),
            });
        }
    }
    for (const table of stack) {
        finishRow(table);
    }
    return definitions;
}

function reportDefinitions(text) {
    return Array.from(text.matchAll(/^[ \t]*([A-Za-z_]\w*)[ \t]*[=:][ \t]*(\S[^\r\n]*)$/gm), match => ({
        name: match[1],
        value: match[2].trim(),
        offset: match.index + match[0].indexOf(match[1]),
        selectionLength: match[1].length,
        source: '文本报告',
    }));
}

function parseDefinitions(text, kind, rules = []) {
    if (kind === 'xml') {
        return xmlDefinitions(text, rules);
    }
    const parse = { header: headerDefinitions, html: htmlDefinitions, report: reportDefinitions }[kind];
    return { definitions: parse(text), assignments: [], sets: [] };
}

function append(map, key, row) {
    if (!map.has(key)) {
        map.set(key, []);
    }
    map.get(key).push(row);
}

function createIndex(files) {
    const byName = new Map();
    const byPath = new Map();
    const assignments = new Map();
    const valueSets = new Set();
    const functions = new Map();
    const codeFiles = new Map();
    const runnables = new Map();
    const codeFunctions = [];
    for (const [uri, file] of files) {
        for (const definition of file.definitions) {
            const located = { ...definition, uri };
            append(byName, definition.name, located);
            if (definition.path) {
                append(byPath, definition.path, located);
            }
        }
        for (const assignment of file.assignments) {
            append(assignments, assignment.ref, { ...assignment, uri });
        }
        for (const set of file.sets) {
            valueSets.add(set);
        }
        for (const runnable of file.runnables ?? []) {
            append(runnables, runnable.name, { ...runnable, uri });
        }
        if (file.code) {
            codeFiles.set(uri, file.code.includes);
            for (const definition of file.code.functions) {
                const located = { ...definition, uri };
                append(functions, definition.name, located);
                codeFunctions.push(located);
            }
        }
    }
    const includeLookup = new IncludeLookup(codeFiles.keys());
    return { byName, byPath, assignments, valueSets, functions, codeFiles, codeFunctions, runnables, includeLookup };
}

function runnableLinks(index, name) {
    const aliases = name.startsWith('RTE_RUNNABLE_') ? index.byName.get(name) ?? [] : [];
    const symbols = new Set([name, ...aliases.map(alias => alias.value).filter(value => identifier.test(value ?? ''))]);
    const models = [...symbols].flatMap(symbol => index.runnables.get(symbol) ?? []);
    const generated = [];
    const implementations = new Set();
    for (const model of models) {
        const macro = 'RTE_RUNNABLE_' + model.shortName;
        const matches = (index.byName.get(macro) ?? []).filter(entry => entry.value === model.name && entry.source === '头文件宏');
        generated.push(...matches);
        for (const row of index.functions.get(model.name) ?? []) implementations.add(row);
        if (matches.length) {
            for (const row of index.functions.get(macro) ?? []) implementations.add(row);
        }
    }
    return { models, generated: [...new Set(generated)], implementations: [...implementations] };
}

function findDefinitions(index, symbol, settings) {
    if (Object.hasOwn(settings.symbolMap, symbol)) {
        const target = settings.symbolMap[symbol];
        return (target.startsWith('/') ? index.byPath : index.byName).get(target) ?? [];
    }
    if (index.byName.has(symbol)) {
        return index.byName.get(symbol);
    }
    for (const prefix of settings.symbolPrefixes) {
        if (prefix && symbol.startsWith(prefix)) {
            const definitions = index.byName.get(symbol.slice(prefix.length));
            if (definitions) {
                return definitions;
            }
        }
    }
    return [];
}

function assignedValues(index, path, selected) {
    const assignments = index.assignments.get(path) ?? [];
    if (!path || !selected) {
        return { assignments };
    }
    const matches = [...index.valueSets].filter(set => set === selected || set.endsWith('/' + selected));
    if (matches.length !== 1) {
        return { assignments, selectionError: matches.length > 1 ? '值集短名称有重名' : '未找到所选值集' };
    }
    return { assignments: assignments.filter(assignment => assignment.set === matches[0]), selectedSet: matches[0] };
}

module.exports = { parseDefinitions, createIndex, findDefinitions, assignedValues, identifier, runnableLinks };
