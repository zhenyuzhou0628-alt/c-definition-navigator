'use strict';

const vscode = require('vscode');
const { posix: path } = require('node:path');
const { WorkspaceIndex, section, fileKind, isCodeFile } = require('./workspace-index');
const { findDefinitions, assignedValues, identifier, parseDefinitions, runnableLinks } = require('./definitions');
const { documentCode, functionReference, findFunctions } = require('./functions');
const { IncludeTree, FileFunctions } = require('./views');
const { Relationships, referencesAt, callsAt, selectionAt, locationAt } = require('./relationships');

const languages = ['c', 'cpp'];
const maxHoverRows = 8;
const xmlRunnables = new WeakMap();

function isArxml(uri) {
    return /\.arxml$/i.test(uri.path);
}

function runnableAt(document, position) {
    let cached = xmlRunnables.get(document);
    if (cached?.version !== document.version) {
        try {
            cached = { version: document.version, runnables: parseDefinitions(document.getText(), 'xml').runnables };
        } catch {
            cached = { version: document.version, runnables: [] };
        }
        xmlRunnables.set(document, cached);
    }
    const offset = document.offsetAt(position);
    return cached.runnables.find(record =>
        (record.offset <= offset && offset < record.offset + record.selectionLength)
        || (record.shortOffset <= offset && offset < record.shortOffset + record.shortName.length));
}

function projectPath(value) {
    if (typeof value !== 'string' || !value.trim()) return undefined;
    const candidate = value.trim().replaceAll('\\', '/');
    if (/^(?:\/|[A-Za-z]:)/.test(candidate)) return undefined;
    const relative = path.normalize(candidate);
    return relative === '..' || relative.startsWith('../') ? undefined : relative;
}

function traceProfiles(source, folder, configured) {
    const relative = path.relative(folder.uri.path, source.path);
    const compare = name => process.platform === 'win32' ? name.toLowerCase() : name;
    const profiles = [];
    for (const entry of Array.isArray(configured) ? configured : []) {
        if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) continue;
        const from = projectPath(entry.source);
        const trace = projectPath(entry.trace);
        const directory = projectPath(entry.directory ?? '.');
        if (!from || compare(from) !== compare(relative) || !trace || trace === '.' || !directory) continue;
        profiles.push({ name: entry.name, trace, directory, folder });
    }
    return profiles;
}

function isCodeDocument(document) {
    return languages.includes(document.languageId) || isCodeFile(document.uri);
}

function includeRange(document, include) {
    return new vscode.Range(document.positionAt(include.start), document.positionAt(include.end));
}

function shortText(value, length = 220) {
    const singleLine = value.replace(/\s+/g, ' ');
    return singleLine.length > length ? singleLine.slice(0, length - 1) + '…' : singleLine;
}

function relativePath(uri) {
    return vscode.workspace.asRelativePath(vscode.Uri.parse(uri), false);
}

function hoverFor(result) {
    const { range, symbol, definitions, index, settings } = result;
    const markdown = new vscode.MarkdownString();
    markdown.appendMarkdown('**工程常量** ');
    markdown.appendText(symbol);
    for (const definition of definitions.slice(0, maxHoverRows)) {
        markdown.appendMarkdown('\n\n');
        markdown.appendText(
            `${definition.source} · ${relativePath(definition.uri)}${definition.path ? ' · ' + definition.path : ''}`,
        );
        if (definition.condition) {
            markdown.appendMarkdown('\n\n');
            markdown.appendText(`预处理条件 ${shortText(definition.condition)}`);
        }
        if (definition.value !== undefined) {
            markdown.appendMarkdown('\n\n');
            const label = definition.source.startsWith('头文件') ? '定义表达式' : '记录值';
            markdown.appendText(`${label} ${shortText(definition.value)}`);
        }
        const values = definition.variantConstant || index.assignments.has(definition.path)
            ? assignedValues(index, definition.path, settings.arxmlValueSet)
            : { assignments: [] };
        if (values.selectionError) {
            markdown.appendMarkdown('\n\n');
            markdown.appendText(`${values.selectionError}（${settings.arxmlValueSet}）`);
        } else if (values.selectedSet && !values.assignments.length) {
            markdown.appendMarkdown('\n\n');
            markdown.appendText(`值集 ${values.selectedSet} 中没有该常量的赋值。`);
        }
        for (const entry of values.assignments.slice(0, maxHoverRows)) {
            markdown.appendMarkdown('\n\n');
            markdown.appendText(`值集 ${entry.set} · ${shortText(entry.value)} · ${relativePath(entry.uri)}`);
        }
        if (values.assignments.length > maxHoverRows) {
            markdown.appendMarkdown('\n\n');
            markdown.appendText(`共找到 ${values.assignments.length} 条值集赋值。`);
        }
        if (definition.value === undefined && !values.assignments.length && !values.selectedSet) {
            markdown.appendMarkdown('\n\n');
            markdown.appendText('已找到定义，索引中没有可显示的值。');
        }
    }
    if (definitions.length > maxHoverRows) {
        markdown.appendMarkdown('\n\n');
        markdown.appendText(`共找到 ${definitions.length} 个来源。可通过「跳转到常量来源」查看。`);
    }
    return new vscode.Hover(markdown, range);
}

async function toLink(definition, originSelectionRange, output) {
    try {
        const targetUri = vscode.Uri.parse(definition.uri);
        const document = await vscode.workspace.openTextDocument(targetUri);
        const start = document.positionAt(definition.offset);
        const end = document.positionAt(definition.offset + definition.selectionLength);
        const candidate = new vscode.Range(start, end);
        const targetSelectionRange = document.getText(candidate) === definition.name
            ? candidate
            : new vscode.Range(start, start);
        return { originSelectionRange, targetUri, targetRange: document.lineAt(start).range, targetSelectionRange };
    } catch (error) {
        output.appendLine(`打开 ${relativePath(definition.uri)} 失败：${error.message}`);
        return undefined;
    }
}

function activate(context) {
    const output = vscode.window.createOutputChannel('工程常量导航');
    const indexes = new Map();
    const selector = languages.map(language => ({ language }));
    const codeSelector = [...selector, { pattern: '**/*.[iI][nN][cClL]' }];
    const includeTree = new IncludeTree(indexFor, output);
    const fileFunctions = new FileFunctions(isCodeDocument);
    const relationships = new Relationships();
    const treeView = vscode.window.createTreeView('systemConstants.includeTree', { treeDataProvider: includeTree });
    const relationshipView = vscode.window.createTreeView('systemConstants.relationships', { treeDataProvider: relationships });

    function indexFor(uri) {
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (!folder) {
            return undefined;
        }
        const key = folder.uri.toString();
        if (!indexes.has(key)) {
            indexes.set(key, new WorkspaceIndex(folder, output, () => includeTree.refresh()));
        }
        return indexes.get(key);
    }

    function resetIndexes() {
        for (const index of indexes.values()) {
            index.dispose();
        }
        indexes.clear();
        includeTree.refresh();
    }

    async function resolve(document, position, token, searchFunctions = false) {
        const range = document.getWordRangeAtPosition(position, /[A-Za-z0-9_]+/);
        const symbol = range ? document.getText(range) : '';
        if (!identifier.test(symbol) || token?.isCancellationRequested) {
            return undefined;
        }
        const workspaceIndex = indexFor(document.uri);
        if (!workspaceIndex) {
            return undefined;
        }
        const fromCsv = /\.csv$/i.test(document.uri.path);
        const reference = searchFunctions
            ? functionReference(document.getText(), document.offsetAt(range.start), document.offsetAt(range.end), fromCsv)
            : undefined;
        try {
            const index = await workspaceIndex.load();
            if (token?.isCancellationRequested) {
                return undefined;
            }
            const settings = workspaceIndex.settings;
            const functions = reference
                ? findFunctions(index, reference, document.uri.toString(), fromCsv, settings.includePaths)
                : [];
            const definitions = functions.length || fromCsv ? functions : findDefinitions(index, symbol, settings);
            return definitions.length ? { range, symbol, index, settings, definitions } : undefined;
        } catch (error) {
            output.appendLine(`读取工程索引失败：${error.message}`);
            return undefined;
        }
    }

    function invalidateDocument(document) {
        const folder = vscode.workspace.getWorkspaceFolder(document.uri);
        const index = folder && indexes.get(folder.uri.toString());
        if (index && (fileKind(document.uri) || isCodeFile(document.uri) || index.inventory?.has(document.uri.toString()))) {
            index.invalidate(document.uri);
        }
    }

    async function includeTargets(document, includes, token) {
        const project = indexFor(document.uri);
        if (!project || !includes.length || token.isCancellationRequested) {
            return [];
        }
        try {
            const index = await project.load();
            if (!token.isCancellationRequested) {
                const uri = document.uri.toString();
                return includes.map(include => index.includeLookup.resolve(uri, include, project.settings.includePaths));
            }
        } catch (error) {
            output.appendLine(`Include lookup · ${document.uri.path} · ${error.message}`);
        }
        return [];
    }

    function followEditor(editor) {
        includeTree.follow(editor?.document.uri);
        fileFunctions.follow(editor?.document);
    }

    async function revealRelationships() {
        await relationshipView.reveal(relationships.root, { focus: true, select: false, expand: 1 });
    }

    function editorTarget(uri, position) {
        const editor = vscode.window.activeTextEditor;
        const source = uri instanceof vscode.Uri ? uri : editor?.document.uri;
        if (!source) return undefined;
        const current = editor?.document.uri.toString() === source.toString() ? editor.selection.active : undefined;
        return { uri: source, position: position ?? current ?? new vscode.Position(0, 0) };
    }

    async function treeFor(mode, uri) {
        const source = uri ?? vscode.window.activeTextEditor?.document.uri;
        const folder = source && vscode.workspace.getWorkspaceFolder(source);
        if (!folder || !isCodeFile(source)) {
            vscode.window.showInformationMessage('Open a C/C++ file from the workspace to see its include tree.');
            return;
        }
        let build;
        if (mode === 'build') {
            const list = traceProfiles(source, folder, vscode.workspace.getConfiguration(section, source).get('buildIncludeTraces'));
            if (!list.length) {
                vscode.window.showInformationMessage('Add a trace for this source in systemConstants.buildIncludeTraces.');
                return;
            }
            const pick = list.length === 1 ? { profile: list[0] } : await vscode.window.showQuickPick(
                list.map(profile => ({ label: profile.name, description: profile.trace, profile })),
                { placeHolder: 'Choose a build target' },
            );
            if (!pick) return;
            build = pick.profile;
        }
        const root = includeTree.setRoot(source, true, mode, build);
        await treeView.reveal(root, { focus: true, select: false, expand: 1 });
    }

    followEditor(vscode.window.activeTextEditor);
    context.subscriptions.push(
        output,
        { dispose: resetIndexes },
        includeTree,
        fileFunctions,
        relationships,
        treeView,
        relationshipView,
        vscode.window.registerTreeDataProvider('systemConstants.fileFunctions', fileFunctions),
        vscode.window.onDidChangeActiveTextEditor(followEditor),
        vscode.workspace.onDidChangeWorkspaceFolders(resetIndexes),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration(section)) {
                resetIndexes();
            }
        }),
        vscode.workspace.onDidChangeTextDocument(event => {
            if (event.contentChanges.length) {
                invalidateDocument(event.document);
                if (fileFunctions.document === event.document) {
                    fileFunctions.refresh();
                }
                if (includeTree.root?.uri.toString() === event.document.uri.toString()) {
                    includeTree.refresh();
                }
            }
        }),
        vscode.workspace.onDidSaveTextDocument(invalidateDocument),
        vscode.workspace.onDidCloseTextDocument(invalidateDocument),
        vscode.languages.registerHoverProvider(selector, {
            async provideHover(document, position, token) {
                const result = await resolve(document, position, token);
                return result ? hoverFor(result) : undefined;
            },
        }),
        vscode.languages.registerDocumentLinkProvider(codeSelector, {
            async provideDocumentLinks(document, token) {
                const { includes } = documentCode(document);
                const targets = await includeTargets(document, includes, token);
                return targets.flatMap((uris, index) => uris.length === 1
                    ? [new vscode.DocumentLink(includeRange(document, includes[index]), vscode.Uri.parse(uris[0]))]
                    : []);
            },
        }),
        vscode.languages.registerDefinitionProvider([
            ...codeSelector, { pattern: '**/*.[cC][sS][vV]' }, { pattern: '**/*.[aA][rR][xX][mM][lL]' },
        ], {
            async provideDefinition(document, position, token) {
                if (isArxml(document.uri)) {
                    const record = runnableAt(document, position);
                    const project = indexFor(document.uri);
                    if (!record || !project) return [];
                    const index = await project.load();
                    if (token.isCancellationRequested) return [];
                    const range = selectionAt(document, position)?.range;
                    return (await Promise.all(runnableLinks(index, record.name).implementations
                        .map(row => toLink(row, range, output)))).filter(Boolean);
                }
                if (isCodeDocument(document) && /["<>]/.test(document.lineAt(position).text)) {
                    const offset = document.offsetAt(position);
                    const include = documentCode(document).includes.find(row => row.start <= offset && offset < row.end);
                    if (include) {
                        const [uris = []] = await includeTargets(document, [include], token);
                        const start = new vscode.Position(0, 0);
                        const range = new vscode.Range(start, start);
                        const originSelectionRange = includeRange(document, include);
                        return uris.map(uri => ({
                            originSelectionRange, targetUri: vscode.Uri.parse(uri),
                            targetRange: range, targetSelectionRange: range,
                        }));
                    }
                }
                const result = await resolve(document, position, token, true);
                if (!result) {
                    return undefined;
                }
                const links = [];
                for (const definition of result.definitions) {
                    if (token.isCancellationRequested) {
                        return undefined;
                    }
                    const link = await toLink(definition, result.range, output);
                    if (link) {
                        links.push(link);
                    }
                }
                return links;
            },
        }),
        vscode.commands.registerCommand('systemConstants.openDefinition', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || !languages.includes(editor.document.languageId)) {
                return;
            }
            const result = await resolve(editor.document, editor.selection.active);
            if (!result) {
                vscode.window.showInformationMessage('光标处没有匹配的常量来源。');
                return;
            }
            const options = result.definitions.map(definition => ({
                definition,
                label: definition.path ?? definition.name,
                description: `${definition.source} · ${relativePath(definition.uri)}`,
                detail: [definition.value, definition.condition].filter(Boolean).map(value => shortText(value)).join(' · '),
            }));
            const choice = options.length === 1 ? options[0] : await vscode.window.showQuickPick(options, {
                placeHolder: '选择要打开的常量来源',
                matchOnDescription: true,
                matchOnDetail: true,
            });
            if (choice) {
                const link = await toLink(choice.definition, result.range, output);
                if (link) {
                    await vscode.window.showTextDocument(link.targetUri, { selection: link.targetSelectionRange });
                }
            }
        }),
        vscode.commands.registerCommand('systemConstants.showIncludeTree', uri => treeFor('source', uri)),
        vscode.commands.registerCommand('systemConstants.showIncludedBy', uri => treeFor('reverse', uri)),
        vscode.commands.registerCommand('systemConstants.showBuildIncludeTree', uri => treeFor('build', uri)),
        vscode.commands.registerCommand('systemConstants.openIncludeSite', async (uri, include) => {
            const document = await vscode.workspace.openTextDocument(uri);
            await vscode.window.showTextDocument(document, { selection: includeRange(document, include) });
        }),
        vscode.commands.registerCommand('systemConstants.findReferences', async (uri, position) => {
            const target = editorTarget(uri, position);
            const project = target && indexFor(target.uri);
            if (!project) return;
            const document = await vscode.workspace.openTextDocument(target.uri);
            const result = await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification, title: 'Finding references', cancellable: true,
            }, (_, token) => referencesAt(project, document, target.position, token));
            if (!result) return;
            relationships.setLocations(result.title, result.locations);
            await revealRelationships();
        }),
        vscode.commands.registerCommand('systemConstants.showCallHierarchy', async (uri, position) => {
            const target = editorTarget(uri, position);
            const project = target && indexFor(target.uri);
            if (!project) return;
            const document = await vscode.workspace.openTextDocument(target.uri);
            await relationships.setCalls(await callsAt(project, document, target.position));
            await revealRelationships();
        }),
        vscode.commands.registerCommand('systemConstants.showRunnableLinks', async (uri, position) => {
            const target = editorTarget(uri, position);
            const project = target && indexFor(target.uri);
            if (!project) return;
            const document = await vscode.workspace.openTextDocument(target.uri);
            const runnable = isArxml(document.uri) ? runnableAt(document, target.position) : undefined;
            const name = runnable?.name ?? selectionAt(document, target.position)?.name;
            if (!name) return;
            const index = await project.load();
            const { models, generated, implementations } = runnableLinks(index, name);
            const rows = [...models, ...generated, ...implementations];
            const locations = await Promise.all(rows.map(async row => ({
                ...await locationAt(row.uri, row.offset, row.selectionLength),
                label: row.path ?? (implementations.includes(row) ? 'C implementation · ' : 'Generated alias · ') + row.name,
            })));
            relationships.setLocations(`Runnable Links · ${name}`, locations);
            await revealRelationships();
        }),
        vscode.commands.registerCommand('systemConstants.rebuildIndex', async () => {
            const folders = vscode.workspace.workspaceFolders ?? [];
            if (!folders.length) {
                vscode.window.showInformationMessage('请先在 VS Code 打开工程根目录。');
                return;
            }
            try {
                await vscode.window.withProgress({
                    location: vscode.ProgressLocation.Notification,
                    title: '正在重建工程索引',
                }, async () => {
                    const rebuilt = await Promise.all(folders.map(async folder => {
                        const workspaceIndex = indexFor(folder.uri);
                        workspaceIndex.clear();
                        return workspaceIndex.load();
                    }));
                    const constants = rebuilt.reduce((total, index) => total + index.byName.size, 0);
                    const functions = rebuilt.reduce((total, index) => total + index.functions.size, 0);
                    vscode.window.showInformationMessage(`工程索引已更新，找到 ${constants} 个常量名和 ${functions} 个函数名。`);
                    includeTree.refresh();
                });
            } catch (error) {
                output.appendLine(error.message);
                vscode.window.showErrorMessage('重建工程索引失败，请查看「工程常量导航」输出。');
            }
        }),
    );
}

module.exports = { activate, traceProfiles };
