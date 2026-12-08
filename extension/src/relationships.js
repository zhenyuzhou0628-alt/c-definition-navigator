'use strict';

const vscode = require('vscode');
const { posix: path } = require('node:path');
const { NavigationView, openAt } = require('./views');
const { cTokens } = require('./includes');
const { documentCode, findFunctions } = require('./functions');
const { readSource } = require('./workspace-index');

function selectionAt(document, position) {
    const range = document.getWordRangeAtPosition(position, /[A-Za-z_]\w*/);
    if (range) return { name: document.getText(range), range };
}

async function locationAt(uri, offset, length) {
    return documentLocation(await vscode.workspace.openTextDocument(vscode.Uri.parse(uri)), offset, length);
}

function documentLocation(document, offset, length) {
    return { uri: document.uri, range: new vscode.Range(document.positionAt(offset), document.positionAt(offset + length)) };
}

function locationKey(location) {
    return location.uri.toString() + ':' + location.range.start.line + ':' + location.range.start.character;
}

async function referencesAt(project, document, position, token) {
    const selection = selectionAt(document, position);
    if (!selection) return undefined;
    const semantic = await vscode.commands.executeCommand('vscode.executeReferenceProvider', document.uri, position)
        .then(result => result, () => []);
    if (semantic?.length) {
        return { title: `References · ${selection.name}`, locations: [...new Map(semantic.map(r => [locationKey(r), r])).values()] };
    }
    const index = await project.load();
    const open = new Map(vscode.workspace.textDocuments.map(doc => [doc.uri.toString(), doc]));
    const locations = [];
    for (const key of new Set([document.uri.toString(), ...index.codeFiles.keys()])) {
        if (token?.isCancellationRequested) return undefined;
        try {
            const uri = vscode.Uri.parse(key);
            const text = await readSource(uri, open.get(key));
            let target = open.get(key);
            for (const match of cTokens(text)) {
                if (match.value === selection.name) {
                    target ??= await vscode.workspace.openTextDocument(uri);
                    locations.push(documentLocation(target, match.offset, selection.name.length));
                }
            }
        } catch (error) {
            project.output.appendLine(`Reference scan · ${key} · ${error.message}`);
        }
    }
    return { title: `Name matches · ${selection.name}`, locations };
}

function directCalls(index, fn, direction, includePaths) {
    if (direction === 'outgoing') {
        return [...new Set((fn.calls ?? []).flatMap(call => findFunctions(index, call, fn.uri, false, includePaths)))];
    }
    return index.codeFunctions.filter(caller => (caller.calls ?? []).some(call =>
        call.name === fn.name && findFunctions(index, call, caller.uri, false, includePaths).includes(fn)));
}

async function callsAt(project, document, position) {
    const semantic = await vscode.commands.executeCommand('vscode.prepareCallHierarchy', document.uri, position)
        .then(result => result, () => []);
    if (semantic?.length) {
        return {
            title: 'Call Hierarchy',
            functions: semantic,
            choose: async (fn, direction) => {
                const incoming = direction === 'incoming';
                const results = await vscode.commands.executeCommand(incoming ? 'vscode.provideIncomingCalls' : 'vscode.provideOutgoingCalls', fn);
                return (results ?? []).map(edge => incoming ? edge.from : edge.to);
            },
            locate: async fn => ({ uri: fn.uri, range: fn.selectionRange }),
        };
    }
    const index = await project.load();
    const origin = document.uri.toString();
    const selection = selectionAt(document, position);
    const offset = document.offsetAt(position);
    const enclosing = documentCode(document).functions.find(fn => fn.offset <= offset && offset < fn.bodyEnd);
    const includePaths = project.settings.includePaths;
    const functions = selection ? findFunctions(index, selection, origin, false, includePaths) : [];
    const fallback = enclosing && index.functions.get(enclosing.name)?.find(fn => fn.uri === origin && fn.offset === enclosing.offset);
    return {
        title: 'Direct Calls · Source Scan',
        functions: functions.length ? functions : fallback ? [fallback] : [],
        choose: async (fn, direction) => directCalls(index, fn, direction, includePaths),
        locate: fn => locationAt(fn.uri, fn.offset, fn.selectionLength),
    };
}

class Relationships extends NavigationView {
    setLocations(title, locations) {
        this.setRoot(title, locations.map((location, index) => ({
            id: 'location:' + index, location, label: location.label ?? path.basename(location.uri.path),
        })));
    }

    async setCalls({ title, functions, choose, locate }) {
        const roots = await Promise.all(functions.map(async (fn, index) => {
            const location = await locate(fn);
            const parent = { label: fn.qualifiedName ?? fn.name, id: 'function:' + index, location };
            parent.children = ['incoming', 'outgoing'].map(direction => ({
                label: direction === 'incoming' ? 'Incoming calls' : 'Outgoing calls',
                id: parent.id + ':' + direction, parent, fn, choose, locate, direction,
            }));
            return parent;
        }));
        this.setRoot(title, roots);
    }

    setRoot(title, children) {
        this.root = { label: title, id: 'relationship-root', children };
        if (!children.length) children.push({ label: 'No results', id: 'empty', parent: this.root });
        for (const child of children) child.parent = this.root;
        this.changed.fire();
    }

    getParent(item) {
        return item.parent;
    }

    async getChildren(item) {
        if (!item) return this.root ? [this.root] : [];
        if (item.children) return item.children;
        if (!item.choose || item.cycle) return [];
        try {
            const rows = await item.choose(item.fn, item.direction);
            if (!rows.length) return [{ label: 'No calls', id: item.id + ':empty', parent: item }];
            return await Promise.all(rows.map(async (fn, index) => {
                const location = await item.locate(fn);
                const key = locationKey(location);
                let cycle = false;
                for (let ancestor = item; ancestor; ancestor = ancestor.parent) {
                    if (ancestor.location && locationKey(ancestor.location) === key) {
                        cycle = true;
                        break;
                    }
                }
                return {
                    fn, label: fn.qualifiedName ?? fn.name, id: item.id + ':' + index, parent: item,
                    choose: item.choose, locate: item.locate, direction: item.direction, location, cycle,
                };
            }));
        } catch (error) {
            return [{ label: 'Call hierarchy unavailable', id: item.id + ':error', parent: item, detail: error.message }];
        }
    }

    getTreeItem(item) {
        const state = vscode.TreeItemCollapsibleState;
        const row = new vscode.TreeItem(item.label,
            item === this.root ? state.Expanded : item.children || (item.choose && !item.cycle) ? state.Collapsed : state.None);
        row.id = item.id;
        if (item.location) {
            const { uri, range } = item.location;
            row.resourceUri = uri;
            row.description = `${vscode.workspace.asRelativePath(uri, false)}:${range.start.line + 1}${item.cycle ? ' · Cycle' : ''}`;
            row.command = openAt(uri, range);
        }
        if (item.detail) row.tooltip = item.detail;
        return row;
    }
}

module.exports = { Relationships, referencesAt, callsAt, directCalls, selectionAt, locationAt };
