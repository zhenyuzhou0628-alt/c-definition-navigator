'use strict';

const { identifier } = require('./definitions');
const { cTokens, includeDirective, reachableFiles } = require('./includes');

const nonFunctionNames = new Set([
    'if', 'while', 'for', 'switch', 'catch', 'return', 'sizeof', 'alignof', '_Alignof',
    'decltype', 'noexcept', 'typeof', '__typeof__', '__attribute__', '__declspec', 'requires',
]);
const suffixWords = new Set(['const', 'volatile', 'override', 'final', 'noexcept', '__attribute__', '__declspec']);
const documentCache = new WeakMap();

function parenthesisGroups(tokens) {
    const groups = [];
    let depth = 0;
    let start;
    for (const [index, token] of tokens.entries()) {
        if (token.value === '(') {
            if (depth++ === 0) {
                start = index;
            }
        } else if (token.value === ')' && --depth === 0) {
            groups.push({ start, end: index });
        }
    }
    return groups;
}

function validSuffix(tokens) {
    const words = tokens.map(token => token.value);
    const groups = new Map(parenthesisGroups(tokens).map(group => [group.start, group.end]));
    for (let index = 0; index < words.length; index++) {
        const word = words[index];
        if (word === '->') {
            return index + 1 < words.length && !words.slice(index).includes('=');
        }
        if (word === '&' || word === '&&') {
            continue;
        }
        if (!suffixWords.has(word)) {
            return false;
        }
        if (groups.has(index + 1)) {
            index = groups.get(index + 1);
        }
    }
    return true;
}

function functionAtBrace(tokens, namespaces) {
    for (const group of parenthesisGroups(tokens)) {
        const nameIndex = group.start - 1;
        const name = tokens[nameIndex];
        if (!name || nonFunctionNames.has(name.value) || !identifier.test(name.value)
            || !validSuffix(tokens.slice(group.end + 1))) {
            continue;
        }
        let prefixEnd = nameIndex;
        const qualifiers = [];
        while (tokens[prefixEnd - 1]?.value === '::' && identifier.test(tokens[prefixEnd - 2]?.value ?? '')) {
            qualifiers.unshift(tokens[prefixEnd - 2].value);
            prefixEnd -= 2;
        }
        const prefix = tokens.slice(0, prefixEnd).map(token => token.value);
        if (!prefix.length || prefix.some(value => ['=', '.', '->', 'return', 'typedef'].includes(value))) {
            continue;
        }
        return {
            name: name.value,
            qualifiedName: [...namespaces.filter(Boolean), ...qualifiers, name.value].join('::'),
            internal: namespaces.includes('') || (!qualifiers.length && prefix.some(value => value === 'static' || value === 'STATIC')),
            offset: name.offset,
            selectionLength: name.value.length,
        };
    }
}

function indexCode(text) {
    const includes = [];
    const functions = [];
    const internalDeclarations = new Set();
    const namespaces = [];
    const wrappers = [];
    let prefix = [];
    let parens = 0;
    let hiddenBraces = 0;
    let tooLong = false;
    let currentFunction;
    let previous;
    let beforePrevious;
    let qualifier;
    for (const token of cTokens(text)) {
        const { value } = token;
        if (value.trimStart().startsWith('#')) {
            const include = includeDirective(token);
            if (include) {
                includes.push(include);
            }
        } else if (hiddenBraces) {
            if (currentFunction && value === '(' && identifier.test(previous?.value ?? '')
                && !nonFunctionNames.has(previous.value) && !['.', '->'].includes(beforePrevious?.value)) {
                currentFunction.calls.push({ name: previous.value, qualifier, offset: previous.offset });
            }
            if (value === '::') {
                const prefix = beforePrevious?.value === '::' ? qualifier ?? '' : '';
                qualifier = identifier.test(previous?.value ?? '') ? prefix + previous.value + '::' : '';
            } else if (previous?.value !== '::') {
                qualifier = undefined;
            }
            beforePrevious = previous;
            previous = token;
            if (value === '{') hiddenBraces++;
            if (value === '}' && --hiddenBraces === 0) {
                if (currentFunction) currentFunction.bodyEnd = token.offset + 1;
                currentFunction = undefined;
            }
        } else if (value === '{' && parens === 0) {
            const words = prefix.map(token => token.value);
            const namespace = words[0] === 'inline' ? words.slice(1) : words;
            if (!tooLong && namespace[0] === 'namespace') {
                namespaces.push(namespace.slice(1).join(''));
                wrappers.push('namespace');
            } else if (words.length === 2 && words[0] === 'extern' && (words[1] === '"C"' || words[1] === '"C++"')) {
                wrappers.push('extern');
            } else {
                const definition = !tooLong && functionAtBrace(prefix, namespaces);
                if (definition) {
                    definition.internal ||= internalDeclarations.has(definition.qualifiedName);
                    definition.calls = [];
                    definition.bodyEnd = text.length;
                    functions.push(definition);
                }
                currentFunction = definition || undefined;
                previous = beforePrevious = qualifier = undefined;
                hiddenBraces = 1;
            }
            prefix = [];
            tooLong = false;
        } else if (parens === 0 && (value === ';' || value === '}')) {
            if (value === '}' && wrappers.pop() === 'namespace') {
                namespaces.pop();
            }
            if (value === ';' && !tooLong && prefix.some(token => token.value === 'static' || token.value === 'STATIC')) {
                const declaration = functionAtBrace(prefix, namespaces);
                if (declaration?.internal) {
                    internalDeclarations.add(declaration.qualifiedName);
                }
            }
            prefix = [];
            tooLong = false;
        } else {
            if (value === '(') parens++;
            if (value === ')') parens = Math.max(0, parens - 1);
            if (prefix.length < 512) {
                prefix.push(token);
            } else {
                tooLong = true;
            }
        }
    }
    return { functions, includes };
}

function documentCode(document) {
    let cached = documentCache.get(document);
    if (cached?.version !== document.version) {
        cached = { version: document.version, code: indexCode(document.getText()) };
        documentCache.set(document, cached);
    }
    return cached.code;
}

function functionReference(text, start, end, fromCsv) {
    const before = text.slice(Math.max(0, start - 256), start);
    const name = text.slice(start, end);
    const qualified = /(?:[A-Za-z_]\w*\s*::\s*)+$/.exec(before);
    const qualifier = qualified?.[0].replace(/\s+/g, '');
    if (fromCsv) {
        return { name, qualifier };
    }
    const lead = qualified ? before.slice(0, qualified.index).trimEnd() : before.trimEnd();
    const after = text.slice(end, end + 512);
    if (/(?:\.|->)$/.test(lead) || (!/^\s*(?:\/\*[\s\S]*?\*\/\s*)*\(/.test(after) && !lead.endsWith('&'))) {
        return undefined;
    }
    for (const token of cTokens(text)) {
        if (token.offset >= start) {
            return token.offset === start && token.value === name ? { name, qualifier } : undefined;
        }
    }
}

function findFunctions(index, reference, origin, fromCsv, includePaths) {
    let candidates = index.functions.get(reference.name) ?? [];
    if (reference.qualifier) {
        const qualified = reference.qualifier + reference.name;
        candidates = candidates.filter(row => row.qualifiedName === qualified || row.qualifiedName.endsWith('::' + qualified));
    }
    if (fromCsv || !candidates.some(row => row.internal)) {
        return candidates;
    }
    const sameFile = candidates.filter(row => row.uri === origin && row.internal);
    if (sameFile.length) {
        return sameFile;
    }
    const reachable = reachableFiles(index, origin, includePaths);
    const visible = candidates.filter(row => row.internal && reachable.has(row.uri));
    return visible.length ? visible : candidates.filter(row => !row.internal);
}

module.exports = { indexCode, documentCode, functionReference, findFunctions };
