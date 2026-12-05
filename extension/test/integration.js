'use strict';

const assert = require('node:assert/strict');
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
