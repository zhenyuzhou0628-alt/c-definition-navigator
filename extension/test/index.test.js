'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parseDefinitions, createIndex, findDefinitions, assignedValues, runnableLinks } = require('../src/definitions');
const { decodeXml } = require('../src/xml');
const { indexCode, functionReference, findFunctions } = require('../src/functions');
const { IncludeLookup, reachableFiles, uniqueIncludes, reverseIncludes, parseIncludeTrace } = require('../src/includes');

function fixture(name) {
    return readFileSync(path.join(__dirname, '..', 'demo', name), 'utf8');
}

test('resolves AUTOSAR assignments across files by their full reference path', () => {
    const definitions = parseDefinitions(fixture('FC_Demo/SystemConstants.arxml'), 'xml');
    const assignments = parseDefinitions(fixture('bin/VariantValues.arxml'), 'xml');
    const index = createIndex([['definition', definitions], ['variants', assignments]]);
    const direct = findDefinitions(index, 'DEMO_FAN_ENABLED', { symbolMap: {}, symbolPrefixes: [] });
    assert.equal(direct[0].uri, 'definition');
    assert.equal(direct[0].path, '/System/DEMO_FAN_ENABLED');
    assert.deepEqual(assignedValues(index, direct[0].path, '').assignments.map(entry => entry.value), ['0', '1']);
    assert.deepEqual(assignedValues(index, direct[0].path, 'Road').assignments.map(entry => entry.value), ['1']);
    assert.deepEqual(assignedValues(index, '/Other/DEMO_FAN_ENABLED', 'Road').assignments, []);
    assert.equal(assignedValues(index, direct[0].path, 'Unknown').selectionError, '未找到所选值集');
});

test('supports namespace prefixes, XML attributes, CDATA, and UTF-16', () => {
    const text = '<p:ROOT xmlns:p="test"><p:SYSVAR id="EngineLimit"><p:DATA><p:DEFAULT><![CDATA[45 < 60]]></p:DEFAULT></p:DATA></p:SYSVAR></p:ROOT>';
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const rules = [{ element: 'SYSVAR', name: '@id', value: 'DATA/DEFAULT' }];
    const [entry] = parseDefinitions(decodeXml(bytes), 'xml', rules).definitions;
    assert.equal(entry.value, '45 < 60');
    assert.equal(text.slice(entry.offset, entry.offset + entry.selectionLength), 'EngineLimit');
});

test('rejects unclosed elements and reads neither XML comments nor external entities', () => {
    assert.throws(() => parseDefinitions('<ROOT><NAME></ROOT>', 'xml'), /结束标签不匹配/);
    const text = '<!DOCTYPE ROOT [<!ENTITY ext SYSTEM "file:///never-open">]><ROOT><!-- <SYSTEM-CONSTANT name="FAKE" value="1"/> --><SYSTEM-CONSTANT name="REAL" value="A &amp; &ext; &gt; B"/></ROOT>';
    const definitions = parseDefinitions(text, 'xml').definitions;
    assert.equal(definitions.length, 1);
    assert.equal(definitions[0].value, 'A & &ext; > B');
});

test('keeps same-name ARXML definitions distinct and honors explicit symbol maps', () => {
    const files = ['A', 'B'].map((pkg, index) => [pkg, parseDefinitions(
        `<AR-PACKAGE><SHORT-NAME>${pkg}</SHORT-NAME><ELEMENTS><CONSTANT-SPECIFICATION><SHORT-NAME>CAP</SHORT-NAME><VALUE-SPEC><NUMERICAL-VALUE-SPECIFICATION><VALUE>${index}</VALUE></NUMERICAL-VALUE-SPECIFICATION></VALUE-SPEC></CONSTANT-SPECIFICATION></ELEMENTS></AR-PACKAGE>`,
        'xml',
    )]);
    const index = createIndex(files);
    assert.equal(findDefinitions(index, 'X_CAP', { symbolMap: {}, symbolPrefixes: ['X_'] }).length, 2);
    assert.deepEqual(
        findDefinitions(index, 'CAP', { symbolMap: { CAP: '/B/CAP' }, symbolPrefixes: [] }).map(row => row.value),
        ['1'],
    );
});

test('reads object macros, continuation lines, and simple const declarations with offsets', () => {
    const text = [
        '/* #define BAD 999 */',
        '#if defined(BENCH)',
        '# define SPEED_LIMIT (100U + \\',
        ' 5U) /* high range */',
        '#else',
        '#define SPEED_LIMIT 40U',
        '#endif',
        '#define FUNCTION(x) ((x) + 1)',
        '#define EMPTY',
        'static const unsigned int GAIN = 7U;',
        '#define LABEL "https://test.local/"',
    ].join('\r\n');
    const definitions = parseDefinitions(text, 'header').definitions;
    assert.deepEqual(definitions.map(entry => entry.name), ['SPEED_LIMIT', 'SPEED_LIMIT', 'GAIN', 'LABEL']);
    assert.equal(definitions[0].value.replace(/\s+/g, ' '), '(100U + 5U)');
    assert.match(definitions[1].condition, /#else/);
    assert.equal(definitions[2].value, '7U');
    assert.equal(definitions[3].value, '"https://test.local/"');
    for (const entry of definitions) {
        assert.equal(text.slice(entry.offset, entry.offset + entry.selectionLength), entry.name);
    }
});

test('reads the resolved-value column in generated HTML without treating scripts as report rows', () => {
    const text = '<script>let x = "<table><tr><th>Symbol</th><th>Value</th></tr><tr><td>FAKE</td><td>9</td></tr></table>";</script>'
        + '<table><tr><th>Name<th>Value<th>Resolved Value<tr><td><code>BUILD_ID</code><td>0<td>0x2A</table>';
    const definitions = parseDefinitions(text, 'html').definitions;
    assert.equal(definitions.length, 1);
    assert.equal(definitions[0].value, '0x2A');
    assert.equal(text.slice(definitions[0].offset, definitions[0].offset + definitions[0].selectionLength), 'BUILD_ID');
});

test('reads line-oriented reports and keeps zero-valued constants', () => {
    const text = ' BUILD_LEVEL : 0\r\nTRACE_FLAG = false\r\nprefix OTHER = 3\r\n';
    const definitions = parseDefinitions(text, 'report').definitions;
    assert.deepEqual(definitions.map(entry => [entry.name, entry.value]), [['BUILD_LEVEL', '0'], ['TRACE_FLAG', 'false']]);
});

test('indexes C and AUTOSAR function bodies with exact name offsets', () => {
    const source = [
        '#define BAD_FUNCTION(name) \\',
        '  int name(void) { return 0; }',
        '/* int ignored(void) {} */',
        'int prototype(int x);',
        'static void retained(void);',
        'void retained(void) {}',
        'STATIC FUNC(void, APP_CODE)',
        'RunJob(int value __attribute__((unused)))',
        '{',
        '  if (value) { log_it("static x() {}"); }',
        '}',
        'const char * const text = "void not_a_function() {}";',
        'extern "C" { int plain(int x) { return x; } }',
        'namespace demo { int scale(int x) { return x + 1; } }',
        'int Worker::size() const { return 0; }',
    ].join('\n');
    const { functions } = indexCode(source);
    assert.deepEqual(functions.map(row => [row.qualifiedName, row.internal]), [
        ['retained', true], ['RunJob', true], ['plain', false], ['demo::scale', false], ['Worker::size', false],
    ]);
    for (const row of functions) {
        assert.equal(source.slice(row.offset, row.offset + row.selectionLength), row.name);
    }
});

test('resolves same-file and transitive include statics while keeping foreign statics for CSV searches', () => {
    const control = 'file:///test/Control.c';
    const helpers = 'file:///test/Helpers.c';
    const header = 'file:///test/include/Private.h';
    const index = createIndex([
        [control, '#include "Project.h"\nstatic int local_gain(void) { return 1; }'],
        [helpers, fixture('FC_Demo/Helpers.c') + '\nstatic int foreign_only(void) { return 0; }'],
        ['file:///test/include/Project.h', '#include "Private.h"'],
        [header, 'static inline int header_gain(void) { return 2; }'],
    ].map(([uri, source]) => [uri, { definitions: [], assignments: [], sets: [], code: indexCode(source) }]));
    assert.deepEqual(findFunctions(index, { name: 'demo_scale' }, control, false).map(row => row.uri), [helpers]);
    assert.deepEqual(findFunctions(index, { name: 'local_gain' }, control, false).map(row => row.uri), [control]);
    assert.deepEqual(findFunctions(index, { name: 'local_gain' }, control, true).map(row => row.uri), [control, helpers]);
    assert.deepEqual(findFunctions(index, { name: 'header_gain' }, control, false).map(row => row.uri), [header]);
    assert.deepEqual(findFunctions(index, { name: 'foreign_only' }, control, false), []);
});

test('recognizes text report names and C calls outside comments and strings', () => {
    for (const [text, fromCsv, expected] of [
        ['Example,42', true, { name: 'Example', qualifier: undefined }],
        ['Worker :: Example,value', true, { name: 'Example', qualifier: 'Worker::' }],
        ['value = Example /* note */ (1);', false, { name: 'Example', qualifier: undefined }],
        ['int (*callback)(int) = &Example;', false, { name: 'Example', qualifier: undefined }],
        ['// Example(1)', false, undefined],
        ['"Example(1)"', false, undefined],
        ['obj->Example(1);', false, undefined],
    ]) {
        const start = text.indexOf('Example');
        assert.deepEqual(functionReference(text, start, start + 'Example'.length, fromCsv), expected, text);
    }
});

test('indexes literal include ranges, including continued directives and relative paths', () => {
    const source = [
        '/* #include "fake.h" */',
        '  #  include "detail/Config.h"',
        '#include /* build header */ \\',
        '    <generated/Types.h>',
        '#include SYSTEM_HEADER',
        'const char *text = R"(#include "not_a_directive.h")";',
    ].join('\r\n');
    const { includes } = indexCode(source);
    assert.deepEqual(includes.map(row => row.name), ['detail/Config.h', 'generated/Types.h']);
    assert.deepEqual(includes.map(row => source.slice(row.start, row.end)), ['"detail/Config.h"', '<generated/Types.h>']);
});

test('resolves quoted includes relative to their source, then searches configured folders in order', () => {
    const source = 'file:///project/src/Main.c';
    const local = 'file:///project/src/Config.h';
    const api = 'file:///project/include/Config.h';
    const generated = 'file:///project/generated/Config.h';
    const lookup = new IncludeLookup([source, local, api, generated]);
    const paths = ['file:///project/generated', 'file:///project/include'];
    assert.deepEqual(lookup.resolve(source, { name: 'Config.h', quoted: true }, paths), [local]);
    assert.deepEqual(lookup.resolve(source, { name: 'Config.h', quoted: false }, paths), [generated]);
    assert.deepEqual(lookup.resolve(source, { name: '../include/Config.h', quoted: true }, paths), [api]);
    assert.deepEqual(lookup.resolve(source, { name: 'Config.h', quoted: false }), [generated, api, local]);
    assert.deepEqual(lookup.resolve(source, { name: 'Missing.h', quoted: true }), []);
});

test('follows transitive include references once when a guarded header recurs', () => {
    const root = 'file:///project/Main.c';
    const first = 'file:///project/First.h';
    const second = 'file:///project/Second.h';
    const files = [
        [root, '#include "First.h"'],
        [first, '#include "Second.h"'],
        [second, '#include "First.h"\n#include "Missing.h"'],
    ];
    const index = createIndex(files.map(([uri, text]) => [uri, { definitions: [], assignments: [], sets: [], code: indexCode(text) }]));
    assert.deepEqual([...reachableFiles(index, root)], [root, first, second]);
});

test('indexes qualified direct calls within their function bodies', () => {
    const text = 'void f(void) { if (ok()) ns::detail::run(); obj.run(); log("bogus()"); }\nvoid g() { f(); }';
    const { functions } = indexCode(text);
    assert.deepEqual(functions.map(fn => fn.calls.map(call => [call.qualifier, call.name])),
        [[[undefined, 'ok'], ['ns::detail::', 'run'], [undefined, 'log']], [[undefined, 'f']]]);
    assert.equal(text[functions[0].bodyEnd - 1], '}');
});

test('reverses only resolved includes and parses nested compiler traces', () => {
    const source = 'file:///project/Main.c';
    const header = 'file:///project/sub/Config.h';
    const code = new Map([
        [source, indexCode('#include "sub/Config.h"\n#include <Config.h>').includes],
        [header, []], ['file:///project/alternate/Config.h', []],
    ]);
    const reverse = reverseIncludes({ codeFiles: code, includeLookup: new IncludeLookup(code.keys()) }, []);
    assert.deepEqual(reverse.get(header).map(item => [item.origin, item.include.name]), [[source, 'sub/Config.h']]);
    assert.equal(reverse.size, 1);
    assert.deepEqual(parseIncludeTrace('warning ignored\n. a.h\n.. b.h\n. C:\\SDK Folder\\c.h\n'),
        [{ path: 'a.h', children: [{ path: 'b.h', children: [] }] }, { path: 'C:\\SDK Folder\\c.h', children: [] }]);
});

test('keeps the first include of each resolved header within a file', () => {
    const source = 'file:///project/Main.c';
    const other = 'file:///project/Sub.c';
    const header = 'file:///project/sub/Config.h';
    const alternate = 'file:///project/alternate/Config.h';
    const includes = indexCode([
        '#include "sub/Config.h"',
        '#include "./sub/../sub/Config.h"',
        '#include "alternate/Config.h"',
        '#include <Config.h>',
        '#include <./Config.h>',
        '#include "Missing.h"',
        '#include "./Missing.h"',
    ].join('\n')).includes;
    const codeFiles = new Map([[source, includes], [other, includes.slice(1, 2)], [header, []], [alternate, []]]);
    const includeLookup = new IncludeLookup(codeFiles.keys());
    const nodes = [...uniqueIncludes(includeLookup, source, includes, [])];
    assert.deepEqual(nodes.map(row => row.include.name), ['sub/Config.h', 'alternate/Config.h', 'Config.h', 'Missing.h']);
    assert.deepEqual(nodes.map(row => row.matches), [[header], [alternate], [alternate, header], []]);
    const reverse = reverseIncludes({ codeFiles, includeLookup }, []);
    assert.deepEqual(reverse.get(header).map(row => [row.origin, row.include.start]),
        [[source, includes[0].start], [other, includes[1].start]]);
});

test('merges repeated siblings in the build trace without dropping their dependencies', () => {
    const trace = [
        '. common/Config.h', '.. common/First.h',
        '. ./common/Config.h', '.. ./common/First.h', '... common/Extra.h', '.. common/Second.h',
        '. other/Config.h', '.. common/First.h',
    ].join('\n');
    const [common, other, extra] = parseIncludeTrace(trace);
    assert.equal(extra, undefined);
    assert.deepEqual([common.path, other.path], ['common/Config.h', 'other/Config.h']);
    assert.deepEqual(common.children.map(child => child.path), ['common/First.h', 'common/Second.h']);
    assert.deepEqual(common.children[0].children.map(child => child.path), ['common/Extra.h']);
    assert.deepEqual(other.children, [{ path: 'common/First.h', children: [] }]);
});

test('joins a Runnable by its C symbol and an explicit generated alias', () => {
    const arxml = fixture('FC_Demo/Runnables.arxml');
    const sourceUri = 'file:///project/FC_Demo/Control.c';
    const index = createIndex([
        ['file:///project/FC_Demo/Runnables.arxml', parseDefinitions(arxml, 'xml')],
        ['file:///project/bin/Rte_Control.h', parseDefinitions(fixture('bin/Rte_Control.h'), 'header')],
        [sourceUri, { definitions: [], assignments: [], sets: [], code: indexCode(fixture('FC_Demo/Control.c')) }],
    ]);
    const result = runnableLinks(index, 'RTE_RUNNABLE_ControlMain');
    assert.deepEqual(result.models.map(row => row.path), ['/Demo/Controller/Behavior/ControlMain']);
    assert.deepEqual(result.implementations.map(row => row.uri), [sourceUri]);
    assert.deepEqual(runnableLinks(index, 'demo_control').generated.map(row => row.name), ['RTE_RUNNABLE_ControlMain']);
    assert.equal(arxml.slice(result.models[0].offset, result.models[0].offset + result.models[0].selectionLength), 'demo_control');
});
