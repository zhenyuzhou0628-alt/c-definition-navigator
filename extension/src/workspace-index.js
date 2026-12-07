'use strict';

const vscode = require('vscode');
const { decodeXml } = require('./xml');
const { parseDefinitions, createIndex } = require('./definitions');
const { indexCode } = require('./functions');

const section = 'systemConstants';
const maxFileBytes = 32 * 1024 * 1024;

function fileKind(uri) {
    const path = uri.path.toLowerCase();
    if (/\.(?:arxml|xml)$/.test(path)) {
        return 'xml';
    }
    if (/\.(?:h|hh|hpp|hxx)$/.test(path)) {
        return 'header';
    }
    if (/\.html?$/.test(path)) {
        return 'html';
    }
}

function isCodeFile(uri) {
    return /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl)$/i.test(uri.path);
}

class WorkspaceIndex {
    constructor(folder, output, onCodeChange) {
        this.folder = folder;
        this.output = output;
        this.onCodeChange = onCodeChange;
        this.revision = 0;
        this.cache = new Map();
        const configuration = vscode.workspace.getConfiguration(section, folder.uri);
        this.patterns = [
            [configuration.get('include'), 'constant'],
            [configuration.get('textReportInclude'), 'report'],
            [configuration.get('functionInclude'), 'function'],
        ].filter(([glob]) => typeof glob === 'string' && glob.trim())
            .map(([glob, purpose]) => [new vscode.RelativePattern(folder, glob.trim()), purpose]);
        const exclude = configuration.get('exclude');
        this.exclude = typeof exclude === 'string' && exclude.trim()
            ? new vscode.RelativePattern(folder, exclude.trim())
            : null;
        const rules = configuration.get('xmlRules');
        const symbolMap = configuration.get('symbolMap');
        const prefixes = configuration.get('symbolPrefixes');
        const valueSet = configuration.get('arxmlValueSet');
        const includePaths = configuration.get('includePaths');
        this.settings = {
            xmlRules: Array.isArray(rules) ? rules.filter(rule => rule
                && ['element', 'name', 'value'].every(key => typeof rule[key] === 'string' && rule[key])) : [],
            symbolMap: symbolMap && typeof symbolMap === 'object'
                ? Object.fromEntries(Object.entries(symbolMap).filter(([, target]) => typeof target === 'string' && target.trim())
                    .map(([symbol, target]) => [symbol, target.trim()]))
                : {},
            symbolPrefixes: Array.isArray(prefixes) ? prefixes.filter(prefix => typeof prefix === 'string') : [],
            arxmlValueSet: typeof valueSet === 'string' ? valueSet.trim() : '',
            includePaths: Array.isArray(includePaths) ? includePaths
                .filter(dir => typeof dir === 'string' && dir.trim())
                .map(dir => dir.trim().replaceAll('\\', '/'))
                .filter(dir => !/^(?:\/|[A-Za-z]:)/.test(dir) && !dir.split('/').includes('..'))
                .map(dir => vscode.Uri.joinPath(folder.uri, dir).toString()) : [],
        };
        this.watchers = this.patterns.map(([pattern]) => {
            const watcher = vscode.workspace.createFileSystemWatcher(pattern);
            watcher.onDidCreate(uri => this.invalidate(uri, true));
            watcher.onDidDelete(uri => this.invalidate(uri, true));
            watcher.onDidChange(uri => this.invalidate(uri));
            return watcher;
        });
    }

    invalidate(uri, membershipChanged = false) {
        const key = uri.toString();
        if (membershipChanged || !this.inventory || this.inventory.has(key)) {
            this.cache.delete(key);
            this.revision++;
            if (isCodeFile(uri)) {
                this.onCodeChange?.();
            }
        }
        if (membershipChanged) {
            this.inventory = undefined;
        }
    }

    clear() {
        this.inventory = undefined;
        this.cache.clear();
        this.revision++;
    }

    async load() {
        if (this.loadedRevision === this.revision) {
            return this.index;
        }
        if (!this.pending) {
            this.pending = this.refresh().finally(() => { this.pending = undefined; });
        }
        return this.pending;
    }

    async discoverFiles() {
        const matched = await Promise.all(this.patterns.map(([pattern]) => vscode.workspace.findFiles(pattern, this.exclude)));
        const inventory = new Map();
        for (const [index, uris] of matched.entries()) {
            const [, purpose] = this.patterns[index];
            for (const uri of uris) {
                const owner = vscode.workspace.getWorkspaceFolder(uri);
                if (owner?.uri.toString() !== this.folder.uri.toString()) {
                    continue;
                }
                const kind = purpose === 'function' ? undefined : fileKind(uri) ?? (purpose === 'report' ? 'report' : undefined);
                const scanCode = purpose === 'function' && isCodeFile(uri);
                if (kind || scanCode) {
                    const key = uri.toString();
                    const entry = inventory.get(key) ?? { uri };
                    entry.kind ??= kind;
                    entry.scanCode ||= scanCode;
                    inventory.set(key, entry);
                }
            }
        }
        return inventory;
    }

    async read(file, openDocument) {
        const { uri, kind, scanCode } = file;
        try {
            let text;
            if (openDocument?.isDirty) {
                text = openDocument.getText();
                if (Buffer.byteLength(text, 'utf-8') > maxFileBytes) {
                    throw new Error('文件超过 32 MiB');
                }
            } else {
                const stat = await vscode.workspace.fs.stat(uri);
                if (stat.size > maxFileBytes) {
                    throw new Error('文件超过 32 MiB');
                }
                text = decodeXml(await vscode.workspace.fs.readFile(uri));
            }
            const constants = kind
                ? parseDefinitions(text, kind, this.settings.xmlRules)
                : { definitions: [], assignments: [], sets: [] };
            const code = scanCode || kind === 'header' ? indexCode(text) : undefined;
            return { ...constants, code: scanCode ? code : code && { includes: code.includes, functions: [] } };
        } catch (error) {
            this.output.appendLine(`跳过 ${vscode.workspace.asRelativePath(uri)}：${error.message}`);
            return undefined;
        }
    }

    async refresh() {
        let revision;
        let inventory;
        let results;
        do {
            revision = this.revision;
            inventory = this.inventory ?? await this.discoverFiles();
            const openDocuments = new Map(vscode.workspace.textDocuments.map(doc => [doc.uri.toString(), doc]));
            results = new Map();
            const entries = inventory.entries();
            const consume = async () => {
                for (const [key, file] of entries) {
                    if (this.revision !== revision) {
                        return;
                    }
                    const result = this.cache.has(key)
                        ? this.cache.get(key)
                        : await this.read(file, openDocuments.get(key));
                    results.set(key, result);
                }
            };
            await Promise.all(Array.from({ length: 4 }, consume));
        } while (revision !== this.revision);

        this.inventory = inventory;
        this.cache = results;
        const valid = [...results].filter(([, file]) => file);
        this.index = createIndex(valid);
        this.loadedRevision = revision;
        return this.index;
    }

    dispose() {
        for (const watcher of this.watchers) {
            watcher.dispose();
        }
    }
}

module.exports = { WorkspaceIndex, section, fileKind, isCodeFile };
