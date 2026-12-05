'use strict';

const { TextDecoder } = require('node:util');

const entities = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"' };
const attributePattern = /\s+([^\s=/<>'"]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;

function decodeXml(bytes) {
    const prefix = Buffer.from(bytes.subarray(0, 4));
    let encoding = 'utf-8';
    if (prefix[0] === 0xff && prefix[1] === 0xfe || prefix[0] === 0x3c && prefix[1] === 0) {
        encoding = 'utf-16le';
    } else if (prefix[0] === 0xfe && prefix[1] === 0xff || prefix[0] === 0 && prefix[1] === 0x3c) {
        encoding = 'utf-16be';
    } else {
        const header = Buffer.from(bytes.subarray(0, 256)).toString('latin1');
        const declaration = header.match(/^(?:\xEF\xBB\xBF)?<\?xml\s[^?]*\bencoding\s*=\s*['"]([^'"]+)['"]/i);
        encoding = declaration?.[1] ?? encoding;
    }
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function unescapeXml(text) {
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|apos|quot);/g, (entity, name) => {
        if (Object.hasOwn(entities, name)) {
            return entities[name];
        }
        const codePoint = name.startsWith('#x')
            ? Number.parseInt(name.slice(2), 16)
            : Number.parseInt(name.slice(1), 10);
        return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    });
}

function localName(name) {
    return name.slice(name.lastIndexOf(':') + 1);
}

function trimField(raw, offset, decode = unescapeXml) {
    const trimmed = raw.trim();
    return { text: decode(trimmed).trim(), offset: offset + (trimmed ? raw.indexOf(trimmed) : 0) };
}

// Parses elements and their source offsets. DTD declarations are skipped without resolving entities.
function parseXml(text) {
    const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE\b(?:[^"'\[\]>]|"[^"]*"|'[^']*'|\[(?:<!--(?:[\s\S]*?)-->|<\?[\s\S]*?\?>|[^\]"']|"[^"]*"|'[^']*')*\])*>|<\/?[^\s<>!?/]+(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+/g;
    const root = { children: [], pieces: [] };
    const stack = [root];
    let cursor = 0;
    for (const match of text.matchAll(tokens)) {
        const token = match[0];
        const offset = match.index;
        if (offset !== cursor) {
            throw new Error(`无效 XML（字符 ${cursor + 1}）`);
        }
        cursor += token.length;
        const parent = stack.at(-1);
        if (token.startsWith('<![CDATA[')) {
            parent.pieces.push({ raw: token.slice(9, -3), offset: offset + 9, literal: true });
        } else if (token.startsWith('<?') || token.startsWith('<!')) {
            continue;
        } else if (token.startsWith('</')) {
            const name = token.slice(2, -1).trim();
            if (parent.qualifiedName !== name) {
                throw new Error(`XML 结束标签不匹配（字符 ${offset + 1}）`);
            }
            stack.pop();
        } else if (token.startsWith('<')) {
            const head = /^<([^\s/>]+)/.exec(token);
            const qualifiedName = head[1];
            const attrs = token.slice(head[0].length).replace(/\s*\/?\s*>$/, '');
            const attributes = new Map();
            attributePattern.lastIndex = 0;
            for (const attribute of attrs.matchAll(attributePattern)) {
                const quote = attribute[0].search(/['"]/);
                const raw = attribute[2] ?? attribute[3];
                const valueOffset = offset + head[0].length + attribute.index + quote + 1;
                attributes.set(localName(attribute[1]), trimField(raw, valueOffset));
            }
            const node = { qualifiedName, name: localName(qualifiedName), offset, attributes, children: [], pieces: [] };
            parent.children.push(node);
            if (!token.endsWith('/>')) {
                stack.push(node);
            }
        } else if (parent !== root && /\S/.test(token)) {
            parent.pieces.push({ raw: token, offset, literal: false });
        }
    }
    if (cursor !== text.length || stack.length !== 1 || root.children.length !== 1) {
        throw new Error('XML 文档不完整或有多个根元素');
    }
    return root.children[0];
}

function readField(node, path) {
    for (const step of path.split('/')) {
        if (step.startsWith('@')) {
            return node.attributes.get(step.slice(1));
        }
        node = node.children.find(child => child.name === step);
        if (!node) {
            return undefined;
        }
    }
    if (!node.pieces.length || node.children.length) {
        return undefined;
    }
    const first = trimField(node.pieces[0].raw, node.pieces[0].offset);
    const text = node.pieces.map(piece => piece.literal ? piece.raw : unescapeXml(piece.raw)).join('').trim();
    return { text, offset: first.offset };
}

module.exports = { decodeXml, parseXml, readField };
