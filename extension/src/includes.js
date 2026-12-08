'use strict';

const { posix: path } = require('node:path');

function* cTokens(text) {
    const pattern = /^[\t ]*#(?:\\\r?\n|[^\r\n])*|\/\/(?:\\\r?\n|[^\r\n])*|\/\*[\s\S]*?(?:\*\/|$)|(?:u8|[uUL])?R"([^\s()\\]{0,16})\([\s\S]*?\)\1"|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|[A-Za-z_]\w*|::|->|&&|[^\s]/gm;
    for (const match of text.matchAll(pattern)) {
        const value = match[0];
        if (!value.startsWith('//') && !value.startsWith('/*')) {
            yield { value, offset: match.index };
        }
    }
}

function includeDirective(token) {
    const match = /^([\t ]*#(?:[\t ]|\\\r?\n|\/\*[^\r\n]*?\*\/)*include\b(?:[\t ]|\\\r?\n|\/\*[^\r\n]*?\*\/)*)(?:"([^"\r\n]+)"|<([^>\r\n]+)>)/.exec(token.value);
    if (match) {
        const name = match[2] ?? match[3];
        const start = token.offset + match[1].length;
        return { name, quoted: match[2] !== undefined, start, end: start + name.length + 2 };
    }
}

function keyFor(uri) {
    const url = new URL(uri);
    return url.protocol + '//' + url.host + filePath(url);
}

function filePath(url) {
    return normalizeCase(decodeURIComponent(url.pathname));
}

function normalizeCase(value) {
    return process.platform === 'win32' ? value.toLowerCase() : value;
}

class IncludeLookup {
    constructor(uris) {
        this.byPath = new Map();
        this.byBasename = new Map();
        for (const uri of uris) {
            this.byPath.set(keyFor(uri), uri);
            const basename = path.basename(filePath(new URL(uri)));
            const matches = this.byBasename.get(basename) ?? [];
            matches.push(uri);
            this.byBasename.set(basename, matches);
        }
    }

    resolve(origin, include, includePaths = []) {
        const name = normalizeCase(include.name.replaceAll('\\', '/'));
        const source = new URL(origin);
        const roots = include.quoted
            ? [path.dirname(filePath(source)), ...includePaths.map(uri => filePath(new URL(uri)))]
            : includePaths.map(uri => filePath(new URL(uri)));
        const host = source.protocol + '//' + source.host;
        for (const root of roots) {
            const target = this.byPath.get(host + path.resolve(root, name));
            if (target) {
                return [target];
            }
        }
        const suffix = path.normalize(name);
        return (this.byBasename.get(path.basename(suffix)) ?? [])
            .filter(candidate => filePath(new URL(candidate)).endsWith('/' + suffix))
            .sort();
    }
}

function reachableFiles(index, origin, includePaths) {
    const seen = new Set([origin]);
    const pending = [origin];
    while (pending.length) {
        const current = pending.pop();
        for (const include of index.codeFiles.get(current) ?? []) {
            const matches = index.includeLookup.resolve(current, include, includePaths);
            if (matches.length === 1 && !seen.has(matches[0])) {
                seen.add(matches[0]);
                pending.push(matches[0]);
            }
        }
    }
    return seen;
}

function reverseIncludes(index, includePaths) {
    const result = new Map();
    for (const [origin, includes] of index.codeFiles) {
        for (const include of includes) {
            const matches = index.includeLookup.resolve(origin, include, includePaths);
            if (matches.length !== 1) continue;
            const [target] = matches;
            const users = result.get(target) ?? [];
            users.push({ origin, include });
            result.set(target, users);
        }
    }
    return result;
}

function parseIncludeTrace(text) {
    const root = { children: [] };
    const stack = [root];
    for (const line of text.split(/\r?\n/)) {
        const entry = /^(\.+)[\t ]+(\S.*)$/.exec(line);
        if (!entry) continue;
        const depth = entry[1].length;
        if (depth > stack.length) continue;
        stack.length = depth;
        const node = { path: entry[2].trimEnd(), children: [] };
        stack[depth - 1].children.push(node);
        stack.push(node);
    }
    return root.children;
}

module.exports = { cTokens, includeDirective, IncludeLookup, reachableFiles, reverseIncludes, parseIncludeTrace };
