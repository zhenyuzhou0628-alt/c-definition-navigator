'use strict';

const { posix: path } = require('node:path');
const { identifier } = require('./definitions');

const nonFunctionNames = new Set([
    'if', 'while', 'for', 'switch', 'catch', 'return', 'sizeof', 'alignof', '_Alignof',
    'decltype', 'noexcept', 'typeof', '__typeof__', '__attribute__', '__declspec', 'requires',
]);
const suffixWords = new Set(['const', 'volatile', 'override', 'final', 'noexcept', '__attribute__', '__declspec']);

function* cTokens(text) {
    const pattern = /^[\t ]*#(?:\\\r?\n|[^\r\n])*|\/\/(?:\\\r?\n|[^\r\n])*|\/\*[\s\S]*?(?:\*\/|$)|(?:u8|[uUL])?R"([^\s()\\]{0,16})\([\s\S]*?\)\1"|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|[A-Za-z_]\w*|::|->|&&|[^\s]/gm;
    for (const match of text.matchAll(pattern)) {
        const value = match[0];
        if (!value.startsWith('//') && !value.startsWith('/*')) {
            yield { value, offset: match.index };
        }
    }
}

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
    for (const token of cTokens(text)) {
        const { value } = token;
        if (value.trimStart().startsWith('#')) {
            const include = /^\s*#\s*include\s*(?:"([^"]+)"|<([^>]+)>)/.exec(value.replace(/\\\r?\n/g, ''));
            if (include) {
                includes.push({ name: include[1] ?? include[2], quoted: include[1] !== undefined });
            }
        } else if (hiddenBraces) {
            if (value === '{') hiddenBraces++;
            if (value === '}') hiddenBraces--;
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
                    functions.push(definition);
                }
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

function normalizedPath(uri) {
    const decoded = decodeURIComponent(new URL(uri).pathname);
    return process.platform === 'win32' ? decoded.toLowerCase() : decoded;
}

function reachableFiles(codeFiles, origin) {
    const byPath = new Map();
    const byBasename = new Map();
    for (const uri of codeFiles.keys()) {
        const filePath = normalizedPath(uri);
        byPath.set(filePath, uri);
        const basename = path.basename(filePath);
        const matches = byBasename.get(basename) ?? [];
        matches.push(filePath);
        byBasename.set(basename, matches);
    }
    const seen = new Set([origin]);
    const pending = [origin];
    while (pending.length) {
        const current = pending.pop();
        for (const include of codeFiles.get(current) ?? []) {
            const name = include.name.replaceAll('\\', '/');
            const normalized = process.platform === 'win32' ? name.toLowerCase() : name;
            const direct = include.quoted && byPath.get(path.join(path.dirname(normalizedPath(current)), normalized));
            const matches = direct ? [] : (byBasename.get(path.basename(normalized)) ?? [])
                .filter(candidate => candidate.endsWith('/' + normalized));
            const uri = direct || (matches.length === 1 ? byPath.get(matches[0]) : undefined);
            if (uri && !seen.has(uri)) {
                seen.add(uri);
                pending.push(uri);
            }
        }
    }
    return seen;
}

function findFunctions(index, reference, origin, fromCsv) {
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
    const reachable = reachableFiles(index.codeFiles, origin);
    const visible = candidates.filter(row => row.internal && reachable.has(row.uri));
    return visible.length ? visible : candidates.filter(row => !row.internal);
}

module.exports = { indexCode, functionReference, findFunctions };
