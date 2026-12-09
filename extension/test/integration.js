'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');
const { setTimeout } = require('node:timers/promises');

async function run() {
    const root = vscode.workspace.workspaceFolders[0].uri;
    const csv = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'Functions.csv'));

    async function functionTargets(document, symbol, last = false) {
        const offset = last ? document.getText().lastIndexOf(symbol) : document.getText().indexOf(symbol);
        const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', document.uri, document.positionAt(offset + 1));
        const names = [];
        for (const link of defs ?? []) {
            const targetUri = link.targetUri ?? link.uri;
            const target = await vscode.workspace.openTextDocument(targetUri);
            const nameRange = link.targetSelectionRange ?? link.range;
            assert.equal(target.getText(nameRange), symbol);
            names.push(targetUri.path.split('/').at(-1));
        }
        return names.sort();
    }

    let csvTargets;
    for (let attempt = 0; attempt < 30; attempt++) {
        csvTargets = await functionTargets(csv, 'demo_scale');
        if (csvTargets.length) break;
        await setTimeout(200);
    }
    assert.deepEqual(csvTargets, ['Helpers.c'], 'CSV navigation activates without opening a C document');
    assert.deepEqual(await functionTargets(csv, 'local_gain'), ['Control.c', 'Helpers.c']);
    assert.deepEqual(await functionTargets(csv, 'header_gain'), ['Helpers.h']);

    const sourceUri = vscode.Uri.joinPath(root, 'FC_Demo', 'Control.c');
    const source = await vscode.workspace.openTextDocument(sourceUri);
    const extension = vscode.extensions.getExtension('local-engineering.system-constants');
    assert.ok(extension);
    await extension.activate();
    assert.deepEqual(await functionTargets(source, 'demo_scale', true), ['Helpers.c']);
    assert.deepEqual(await functionTargets(source, 'local_gain', true), ['Control.c']);
    assert.deepEqual(await functionTargets(source, 'header_gain', true), ['Helpers.h']);

    const position = symbol => source.positionAt(source.getText().indexOf(symbol) + 1);
    const helperUri = vscode.Uri.joinPath(root, 'FC_Demo', 'Helpers.h');
    const configUri = vscode.Uri.joinPath(root, 'FC_Demo', 'detail', 'ScaleConfig.h');
    const helper = await vscode.workspace.openTextDocument(helperUri);
    const fromInclude = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', sourceUri, position('Helpers.h'));
    assert.ok(fromInclude.some(link => (link.targetUri ?? link.uri).toString() === helperUri.toString()));
    const nestedOffset = helper.getText().indexOf('detail/ScaleConfig.h');
    const nested = await vscode.commands.executeCommand('vscode.executeLinkProvider', helperUri);
    assert.ok(nested.some(link => link.target?.toString() === configUri.toString()
        && link.range.contains(helper.positionAt(nestedOffset + 'detail'.length))));
    await vscode.commands.executeCommand('systemConstants.showIncludeTree', sourceUri);

    const { IncludeTree, FileFunctions } = require(path.join(extension.extensionPath, 'src/views.js'));
    const { callsAt, referencesAt, Relationships } = require(path.join(extension.extensionPath, 'src/relationships.js'));
    const { traceProfiles } = require(path.join(extension.extensionPath, 'src/extension.js'));
    const { WorkspaceIndex } = require(path.join(extension.extensionPath, 'src/workspace-index.js'));
    const folder = vscode.workspace.workspaceFolders[0];
    const index = new WorkspaceIndex(folder, { appendLine() {} });
    const includes = new IncludeTree(() => index, { appendLine() {} });
    const functions = new FileFunctions(document => ['c', 'cpp'].includes(document.languageId));
    const relationships = new Relationships();
    try {
        const pinned = includes.setRoot(sourceUri);
        const direct = (await includes.getChildren(pinned)).filter(item => item.uri?.toString() === helperUri.toString());
        assert.equal(direct.length, 1, 'A header appears once under its includer');
        const [helpers] = direct;
        const scale = (await includes.getChildren(helpers)).find(item => item.label === 'detail/ScaleConfig.h');
        const control = (await includes.getChildren(scale)).find(item => item.label === '../Control.h');
        assert.equal(scale.uri.toString(), configUri.toString());
        assert.equal(control.uri.path.split('/').at(-1), 'Control.h');
        assert.equal(includes.getParent(scale), helpers);
        includes.follow(vscode.Uri.joinPath(root, 'FC_Demo', 'Helpers.c'));
        assert.equal((await includes.getChildren())[0], pinned);
        const cycle = includes.target(helperUri.toString(), helpers.label, 'cycle', scale, await index.load());
        assert.equal(includes.getTreeItem(cycle).description, 'Cycle');
        assert.deepEqual(await includes.getChildren(cycle), []);

        const reverse = includes.setRoot(helperUri, true, 'reverse');
        const includers = await includes.getChildren(reverse);
        assert.deepEqual(includers.map(item => item.label).sort(), ['Control.c', 'Helpers.c']);
        assert.equal(includes.getTreeItem(includers[0]).command.command, 'systemConstants.openIncludeSite');
        await vscode.commands.executeCommand('systemConstants.showIncludedBy', helperUri);

        const probe = vscode.Uri.joinPath(root, 'FC_Demo', 'VariantProbe.c');
        const configured = vscode.workspace.getConfiguration('systemConstants', probe).get('buildIncludeTraces');
        const [bench, road] = traceProfiles(probe, folder, configured);
        const benchNodes = await includes.getChildren(includes.setRoot(probe, true, 'build', bench));
        assert.deepEqual(benchNodes.map(item => item.label), ['Control.h']);
        const roadNodes = await includes.getChildren(includes.setRoot(probe, true, 'build', road));
        assert.deepEqual(roadNodes.map(item => item.label), ['ScaleConfig.h']);
        assert.equal((await includes.getChildren(roadNodes[0]))[0].label, 'Control.h');
        assert.equal(roadNodes[0].uri.toString(), configUri.toString());

        const allRefs = await referencesAt(index, source, position('demo_scale'));
        assert.ok(allRefs.locations.some(location => location.uri.path.endsWith('/Helpers.h')));
        await vscode.commands.executeCommand('systemConstants.findReferences', sourceUri, position('demo_scale'));
        await relationships.setCalls(await callsAt(index, source, position('demo_scale')));
        const [functionNode] = await relationships.getChildren(relationships.root);
        const [incoming, outgoing] = await relationships.getChildren(functionNode);
        assert.ok((await relationships.getChildren(incoming)).some(node => node.label === 'demo_control'));
        assert.ok((await relationships.getChildren(outgoing)).some(node => node.label === 'local_gain'));
        await vscode.commands.executeCommand('systemConstants.showCallHierarchy', sourceUri, position('demo_scale'));

        const arxmlUri = vscode.Uri.joinPath(root, 'FC_Demo', 'Runnables.arxml');
        const arxml = await vscode.workspace.openTextDocument(arxmlUri);
        for (const symbol of ['ControlMain', 'demo_control']) {
            const at = arxml.positionAt(arxml.getText().indexOf(symbol) + 1);
            const targets = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', arxmlUri, at);
            assert.ok(targets.some(link => (link.targetUri ?? link.uri).toString() === sourceUri.toString()));
        }
        await vscode.commands.executeCommand('systemConstants.showRunnableLinks', sourceUri, position('demo_control'));

        functions.follow(source);
        assert.deepEqual(functions.getChildren().map(element => functions.getTreeItem(element).label),
            ['local_gain', 'demo_control']);
        functions.follow(helper);
        const entries = functions.getChildren();
        assert.equal(entries.length, 1);
        assert.equal(helper.getText(entries[0].range), 'header_gain');
        const command = functions.getTreeItem(entries[0]).command;
        await vscode.commands.executeCommand(command.command, ...command.arguments);
        assert.equal(vscode.window.activeTextEditor.document.uri.toString(), helperUri.toString());
        assert.equal(vscode.window.activeTextEditor.document.getText(vscode.window.activeTextEditor.selection), 'header_gain');
    } finally {
        relationships.dispose();
        functions.dispose();
        includes.dispose();
        index.dispose();
    }

    const hover = async symbol => {
        const result = await vscode.commands.executeCommand('vscode.executeHoverProvider', sourceUri, position(symbol));
        return result.flatMap(hover => hover.contents).map(content => content.value ?? content)
            .join('\n').replaceAll('&nbsp;', ' ').replaceAll('\u00a0', ' ');
    };

    for (const [symbol, value, filename] of [
        ['DEMO_HEADER_GAIN', '7U', 'Control.h'],
        ['DEMO_CEILING', '1200', 'DataTypes.xml'],
        ['DEMO_FAN_ENABLED', '/Variants/Road · 1', 'SystemConstants.arxml'],
        ['DEMO_BUILD_REVISION', '42', 'BuildReport.html'],
        ['DEMO_TRACE_LEVEL', '3', 'BuildConstants.log'],
    ]) {
        const displayed = await hover(symbol);
        assert.ok(displayed.includes(value), `${symbol}: expected ${value} in ${displayed}`);
        const definitions = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', sourceUri, position(symbol));
        const definition = definitions.find(link => (link.targetUri ?? link.uri).path.endsWith('/' + filename));
        assert.ok(definition, `Missing definition for ${symbol}`);
        const target = await vscode.workspace.openTextDocument(definition.targetUri ?? definition.uri);
        assert.equal(target.getText(definition.targetSelectionRange ?? definition.range), symbol);
    }
    assert.match(await hover('DEMO_FAN_ENABLED'), /\/Variants\/Bench · 0/);

    async function waitForHover(predicate, label) {
        for (let attempt = 0; attempt < 30; attempt++) {
            const displayed = await hover('DEMO_BUILD_REVISION');
            if (predicate(displayed)) {
                return;
            }
            await setTimeout(200);
        }
        assert.fail(label);
    }

    const generated = vscode.Uri.joinPath(root, 'bin', 'NewBuild.xml');
    try {
        await vscode.workspace.fs.writeFile(generated, Buffer.from('<SYSTEM-CONSTANT name="DEMO_BUILD_REVISION" value="93"/>'));
        await waitForHover(displayed => displayed.includes('93'), 'New file was not indexed after the watcher notification');
        const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', sourceUri, position('DEMO_BUILD_REVISION'));
        assert.equal(defs.length, 2);
        await vscode.workspace.fs.writeFile(generated, Buffer.from('<SYSTEM-CONSTANT name="DEMO_BUILD_REVISION" value="94"/>'));
        await waitForHover(displayed => displayed.includes('94'), 'Changed file was not reindexed after the watcher notification');
    } finally {
        await vscode.workspace.fs.delete(generated);
    }
    await waitForHover(displayed => !displayed.includes('NewBuild.xml') && displayed.includes('42'), 'Deleted file stayed indexed');
    console.log('Engineering Constants integration checks passed.');
}

module.exports = { run };
