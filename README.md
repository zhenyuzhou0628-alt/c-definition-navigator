# VSCode-Guide

Navigate embedded C/C++ projects in VS Code. Trace references and calls, inspect header dependencies for a selected build, and move between AUTOSAR Runnable models, generated aliases, and C implementations. CSV function lookups and engineering constant hovers work across the workspace.

## Install in VS Code

1. Download [VSCode-Guide 0.5.2](skills/vscode-guide/assets/vscode-guide-0.5.2.vsix).
2. Run **Extensions: Install from VSIX…** in the Command Palette and select the downloaded file.
3. Open the folder containing both your source code and its configuration or generated build reports.

Use **Ctrl+click** or **F12** on an include path, function name, or constant. On macOS, use **Cmd+click** or **F12**. VS Code shows the locations when more than one definition matches. For C/C++ calls, Navigator prefers a matching `static` function in the source file or a reachable header. From a CSV, Navigator can list file-local functions across the workspace.

Inactive `#if` branches get a neutral gray background and more readable text when the C/C++ extension or clangd identifies them. Explicit user and workspace settings take precedence. See [inactive code settings](skills/vscode-guide/references/workspace-settings.md#inactive-code-contrast).

## Explorer views

- **Include Tree** shows the selected file's direct and nested includes. Right-click a source file and choose **Show Include Tree** to pin it as the root. Expand a header to see which files it includes. A header that recurs in the same branch is marked **Cycle**. Multiple matches can be expanded and opened individually.
- **Show Included By** starts at a header and expands toward its includers. Clicking a result opens the relevant `#include` line.
- **Show Build Include Tree** reads the saved GCC/Clang `-H` trace for the selected source file and build target. Add one entry per source and target in `systemConstants.buildIncludeTraces`.
- **File Functions** follows the active C/C++ editor. Click a function to jump to its definition. Functions appear in source order with their line numbers.
- **Code Relationships** displays **Find References**, **Show Call Hierarchy**, and **Show Runnable Links** results. The first two use a language provider when available, with name matching and direct-call scanning as fallbacks. Expand incoming and outgoing calls to follow chains.

The source include tree shows literal directives across conditional branches. The build include tree displays the recorded compiler output for one translation unit. The reverse tree lists uniquely resolved source includes. See the [workspace settings guide](skills/vscode-guide/references/workspace-settings.md).

Each tree lists a file once under the same parent. The same header can appear under each file that includes it. In the build tree, repeated entries under a parent contribute their child headers to a single entry.

## Try the examples

Open [extension/demo](extension/demo) as a folder in VS Code.

| In this file | Try this |
| --- | --- |
| [Functions.csv](extension/demo/Functions.csv) | Ctrl+click `demo_scale` to open the implementation in `Helpers.c`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Ctrl+click the call to `header_gain` to open its `static inline` definition in `Helpers.h`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Ctrl+click `"Helpers.h"`, or expand `Helpers.h` in **Include Tree** to reach `detail/ScaleConfig.h`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Choose `demo_control` under **File Functions** to jump to its definition. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Use **Find References** or **Show Call Hierarchy** on `demo_scale`. |
| [VariantProbe.c](extension/demo/FC_Demo/VariantProbe.c) | Run **Show Build Include Tree** and compare the Bench and Road traces. |
| [Runnables.arxml](extension/demo/FC_Demo/Runnables.arxml) | Press F12 on `demo_control` or `ControlMain` to open the C implementation. Use **Show Runnable Links** to find the model and generated alias. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Hover over `DEMO_BUILD_REVISION` to see `42` from the generated HTML report. |

## Use the optional Codex skill

Copy the entire [skill folder](skills/vscode-guide) to `.agents/skills/vscode-guide` in your project, or to `~/.agents/skills/vscode-guide` to use it across projects. Start a Codex session in your project and try the following prompt.

> Use $vscode-guide to set up VS Code navigation for my C source, include traces, and ARXML Runnables.

The skill helps install the bundled VSIX, configure the workspace, and diagnose missing definitions. The installed VS Code extension provides the editor navigation.

## Configuration and development

- See the [workspace settings guide](skills/vscode-guide/references/workspace-settings.md) for include traces, custom XML formats, aliases, and source filters.
- From [extension](extension), run `node --test test/index.test.js` to test the index and `python scripts/package.py` to rebuild the bundled VSIX. Neither command requires third-party packages.
- The source index covers common C and AUTOSAR `FUNC(...)` definitions and simple C++ syntax. Compiler-aware resolution of active branches, complex C++ overloads, and function-pointer targets is handled by a configured C/C++ language service. Raw binary build outputs require a separate format-specific reader.

## 中文速览

在 VS Code 里从 VSIX 安装扩展。打开工程根目录后，可查引用、调用链和正反向包含关系，也可比较不同构建目标的包含记录，或从 ARXML Runnable 跳到 C 实现。[中文使用说明](extension/README.md)
