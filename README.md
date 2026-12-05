# C Definition Navigator

Jump from a C/C++ call or a function name in a CSV table to its implementation in VS Code. Hover over an engineering constant to see its value and jump to the header, XML/ARXML, or build report that records it.

## Install in VS Code

1. Download [C Definition Navigator 0.3.0](skills/c-definition-navigator/assets/c-definition-navigator-0.3.0.vsix).
2. Run **Extensions: Install from VSIX…** in the Command Palette and select the downloaded file.
3. Open the folder containing both your source code and its configuration or generated build reports.

Use **Ctrl+click** or **F12** on a function name or constant. On macOS, use **Cmd+click** or **F12**. VS Code shows the locations when more than one definition matches. For C/C++ calls, Navigator prefers a matching `static` function in the source file or a reachable header. From a CSV, Navigator can list file-local functions across the workspace.

## Try the examples

Open [extension/demo](extension/demo) as a folder in VS Code.

| In this file | Try this |
| --- | --- |
| [Functions.csv](extension/demo/Functions.csv) | Ctrl+click `demo_scale` to open the implementation in `Helpers.c`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Ctrl+click the call to `header_gain` to open its `static inline` definition in `Helpers.h`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Hover over `DEMO_BUILD_REVISION` to see `42` from the generated HTML report. |

## Use the optional Codex skill

Copy the entire [skill folder](skills/c-definition-navigator) to `.agents/skills/c-definition-navigator` in your project, or to `~/.agents/skills/c-definition-navigator` to use it across projects. Start a Codex session in your project and try the following prompt.

> Use $c-definition-navigator to set up VS Code navigation for my C source and generated ARXML.

The skill helps install the bundled VSIX, configure the workspace, and diagnose missing definitions. The installed VS Code extension provides the editor navigation.

## Configuration and development

- See the [workspace settings guide](skills/c-definition-navigator/references/workspace-settings.md) for custom XML formats, build reports, aliases, and source filters.
- From [extension](extension), run `node --test test/index.test.js` to test the index and `python scripts/package.py` to rebuild the bundled VSIX. Neither command requires third-party packages.
- The source index covers common C and AUTOSAR `FUNC(...)` definitions and simple C++ syntax. Compiler-aware resolution of active branches, complex C++ overloads, and function-pointer targets is handled by a configured C/C++ language service. Raw binary build outputs require a separate format-specific reader.

## 中文速览

在 VS Code 里从 VSIX 安装扩展。打开工程根目录后，可从 C/C++ 或 CSV 跳转到函数实现，也可以悬停查看头文件、XML/ARXML 和编译报告里的常量。配套 Skill 可协助安装和排查。[中文使用说明](extension/README.md)
