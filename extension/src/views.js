'use strict';

const vscode = require('vscode');
const { posix: path } = require('node:path');
const { documentCode } = require('./functions');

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

    setRoot(uri, pinned = true) {
        const id = uri.toString();
        this.root = { uri, id, label: path.basename(uri.path), root: true };
        this.pinned = pinned;
        this.changed.fire();
        return this.root;
    }

    getParent(item) {
        return item.parent;
    }

    target(uri, label, id, parent, index) {
        let circular = false;
        for (let node = parent; node; node = node.parent) {
            if (node.uri?.toString() === uri) {
                circular = true;
                break;
            }
        }
        return { uri: vscode.Uri.parse(uri), label, id, parent, circular, expandable: Boolean(index.codeFiles.get(uri)?.length) };
    }

    async getChildren(item) {
        if (!item) {
            return this.root ? [this.root] : [];
        }
        if (item.matches) {
            return item.matches.map(uri => this.target(uri, item.label, item.id + ':' + uri, item, item.index));
        }
        if (!item.uri || item.circular) {
            return [];
        }
        try {
            const project = this.indexFor(item.uri);
            if (!project) {
                return [];
            }
            const index = await project.load();
            const key = item.uri.toString();
            const includes = index.codeFiles.get(key)
                ?? documentCode(await vscode.workspace.openTextDocument(item.uri)).includes;
            return includes.map(include => {
                const id = item.id + ':' + include.start;
                const matches = index.includeLookup.resolve(key, include, project.settings.includePaths);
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
            this.output.appendLine(`Include Tree · ${item.uri.path} · ${error.message}`);
            return [];
        }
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
            row.description = item.circular ? 'Cycle' : item.root ? path.dirname(relative) : relative;
            row.tooltip = item.circular ? `${relative} (already in this branch)` : relative;
            row.command = openAt(item.uri);
        } else if (item.matches) {
            row.description = `${item.matches.length} matches`;
            row.tooltip = 'Expand to see matching files';
        } else if (item.missing) {
            row.description = 'Unresolved';
            row.tooltip = 'No matching header in the workspace index';
        }
        return row;
    }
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

module.exports = { IncludeTree, FileFunctions };
