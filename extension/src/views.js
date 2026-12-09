'use strict';

const vscode = require('vscode');
const { posix: path, win32 } = require('node:path');
const { documentCode } = require('./functions');
const { uniqueIncludes, reverseIncludes, parseIncludeTrace } = require('./includes');
const reverseCache = new WeakMap();

function isSource(uri) {
    return /\.(?:c|cc|cpp|cxx)$/i.test(uri.path);
}

function openAt(uri, range) {
    return { command: 'vscode.open', title: 'Open', arguments: range ? [uri, { selection: range }] : [uri] };
}

class NavigationView {
    constructor() {
        this.changed = new vscode.EventEmitter();
        this.onDidChangeTreeData = this.changed.event;
    }

    refresh() {
        clearTimeout(this.timeout);
        this.timeout = setTimeout(() => this.changed.fire(), 120);
    }

    dispose() {
        clearTimeout(this.timeout);
        this.changed.dispose();
    }
}

class IncludeTree extends NavigationView {
    constructor(indexFor, output) {
        super();
        this.indexFor = indexFor;
        this.output = output;
    }

    follow(uri) {
        if (!this.pinned && uri && isSource(uri) && this.indexFor(uri)) {
            this.setRoot(uri, false);
        }
    }

    setRoot(uri, pinned = true, mode = 'source', build) {
        this.traceWatcher?.dispose();
        this.traceWatcher = undefined;
        if (build) {
            this.traceWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(build.folder, build.trace));
            this.traceWatcher.onDidCreate(() => this.refresh());
            this.traceWatcher.onDidChange(() => this.refresh());
            this.traceWatcher.onDidDelete(() => this.refresh());
        }
        const id = uri.toString() + ':' + mode + (build ? ':' + build.name : '');
        this.root = { uri, id, label: path.basename(uri.path), root: true, mode, build };
        this.pinned = pinned;
        this.changed.fire();
        return this.root;
    }

    dispose() {
        this.traceWatcher?.dispose();
        super.dispose();
    }

    getParent(item) {
        return item.parent;
    }

    target(uri, label, id, parent, index, reverse) {
        let circular = false;
        for (let node = parent; node; node = node.parent) {
            if (node.uri?.toString() === uri) {
                circular = true;
                break;
            }
        }
        return {
            uri: vscode.Uri.parse(uri), label, id, parent, circular, mode: parent.mode,
            expandable: Boolean((reverse ?? index.codeFiles).get(uri)?.length),
        };
    }

    async getChildren(item) {
        if (!item) {
            return this.root ? [this.root] : [];
        }
        if (item.matches) {
            return item.matches.map(uri => this.target(uri, item.label, item.id + ':' + uri, item, item.index));
        }
        if (item.circular) {
            return [];
        }
        try {
            if (item.mode === 'build') {
                return await this.buildChildren(item);
            }
            if (!item.uri) return [];
            const project = this.indexFor(item.uri);
            if (!project) {
                return [];
            }
            const index = await project.load();
            const key = item.uri.toString();
            if (item.mode === 'reverse') {
                if (!reverseCache.has(index)) reverseCache.set(index, reverseIncludes(index, project.settings.includePaths));
                const reverse = reverseCache.get(index);
                return (reverse.get(key) ?? []).map(({ origin, include }) => ({
                    ...this.target(origin, path.basename(vscode.Uri.parse(origin).path), item.id + ':' + origin + ':' + include.start,
                        item, index, reverse),
                    include,
                }));
            }
            const includes = index.codeFiles.get(key)
                ?? documentCode(await vscode.workspace.openTextDocument(item.uri)).includes;
            return Array.from(uniqueIncludes(index.includeLookup, key, includes, project.settings.includePaths), ({ include, matches }) => {
                const id = item.id + ':' + include.start;
                if (matches.length === 1) {
                    return this.target(matches[0], include.name, id, item, index);
                }
                return {
                    label: include.name, id, parent: item,
                    matches: matches.length ? matches : undefined,
                    index: matches.length ? index : undefined,
                    missing: !matches.length,
                };
            });
        } catch (error) {
            this.output.appendLine(`Include Tree · ${item.uri?.path ?? item.label} · ${error.message}`);
            return [{ label: item.mode === 'build' ? 'Build trace unavailable' : 'Include tree unavailable',
                id: item.id + ':error', parent: item, detail: error.message }];
        }
    }

    async buildChildren(item) {
        let children = item.children;
        if (item.root) {
            const uri = vscode.Uri.joinPath(item.build.folder.uri, item.build.trace);
            const stat = await vscode.workspace.fs.stat(uri);
            if (stat.size > 32 * 1024 * 1024) throw new Error('The include trace exceeds 32 MiB.');
            const bytes = await vscode.workspace.fs.readFile(uri);
            children = parseIncludeTrace(Buffer.from(bytes).toString('utf8'), name => {
                const target = traceUri(item.build, name);
                return process.platform === 'win32' && target?.scheme === 'file'
                    ? target.fsPath.toLowerCase() : target?.toString();
            });
            if (!children.length) return [{ label: 'No include entries in this trace', id: item.id + ':empty', parent: item }];
        }
        const build = item.build;
        return (children ?? []).map((child, position) => {
            const uri = traceUri(build, child.path);
            return {
                ...child, id: item.id + ':' + position, parent: item, mode: 'build', build,
                uri: uri && vscode.workspace.getWorkspaceFolder(uri) ? uri : undefined,
                expandable: child.children.length > 0,
                label: path.basename(child.path.replaceAll('\\', '/')),
                detail: child.path,
            };
        });
    }

    getTreeItem(item) {
        const state = vscode.TreeItemCollapsibleState;
        const collapsible = item.root ? state.Expanded
            : !item.circular && (item.matches || item.expandable) ? state.Collapsed : state.None;
        const row = new vscode.TreeItem(item.label, collapsible);
        row.id = item.id;
        if (item.uri) {
            const relative = vscode.workspace.asRelativePath(item.uri, false);
            row.resourceUri = item.uri;
            row.description = item.circular ? 'Cycle' : item.build && item.root ? item.build.name
                : item.mode === 'reverse' && item.root ? 'Included by' : item.root ? path.dirname(relative) : relative;
            row.tooltip = item.circular ? `${relative} (already in this branch)` : relative;
            row.command = item.include
                ? { command: 'systemConstants.openIncludeSite', title: 'Open Include Site', arguments: [item.uri, item.include] }
                : openAt(item.uri);
        } else if (item.matches) {
            row.description = `${item.matches.length} matches`;
            row.tooltip = 'Expand to see matching files';
        } else if (item.missing) {
            row.description = 'Unresolved';
            row.tooltip = 'No matching header in the workspace index';
        }
        if (item.detail) row.tooltip = item.detail;
        return row;
    }
}

function traceUri(build, file) {
    const { folder, directory } = build;
    const base = vscode.Uri.joinPath(folder.uri, directory);
    if (folder.uri.scheme === 'file' && process.platform === 'win32') {
        if (file.startsWith('/') && !file.startsWith('//')) return undefined;
        return vscode.Uri.file(win32.resolve(base.fsPath, file));
    }
    return base.with({ path: path.resolve(base.path, file) });
}

class FileFunctions extends NavigationView {
    constructor(isSourceDocument) {
        super();
        this.isSourceDocument = isSourceDocument;
    }

    follow(document) {
        this.document = document && this.isSourceDocument(document) ? document : undefined;
        this.refresh();
    }

    getChildren(element) {
        if (element || !this.document) {
            return [];
        }
        const document = this.document;
        return documentCode(document).functions.map(fn => ({
            fn, uri: document.uri,
            range: new vscode.Range(document.positionAt(fn.offset), document.positionAt(fn.offset + fn.selectionLength)),
        }));
    }

    getTreeItem({ fn, uri, range }) {
        const row = new vscode.TreeItem(fn.qualifiedName, vscode.TreeItemCollapsibleState.None);
        row.id = uri.toString() + ':' + fn.offset;
        row.iconPath = new vscode.ThemeIcon('symbol-function');
        row.description = `L${range.start.line + 1}`;
        row.command = openAt(uri, range);
        return row;
    }
}

module.exports = { IncludeTree, FileFunctions, NavigationView, openAt };
