# C Definition Navigator

Jump from a C/C++ call or CSV function name to its implementation in VS Code. Open an included header, trace nested includes, and jump to functions in the active editor. Hover over engineering constants to see values from headers, XML/ARXML, and build reports.

## Install in VS Code

1. Download [C Definition Navigator 0.4.0](skills/c-definition-navigator/assets/c-definition-navigator-0.4.0.vsix).
2. Run **Extensions: Install from VSIX…** in the Command Palette and select the downloaded file.
3. Open the folder containing both your source code and its configuration or generated build reports.

Use **Ctrl+click** or **F12** on an include path, function name, or constant. On macOS, use **Cmd+click** or **F12**. VS Code shows the locations when more than one definition matches. For C/C++ calls, Navigator prefers a matching `static` function in the source file or a reachable header. From a CSV, Navigator can list file-local functions across the workspace.

## Explorer views

- **Include Tree** shows the selected file's direct and nested includes. Right-click a source file and choose **Show Include Tree** to pin it as the root. Expand a header to see which files it includes. A header that recurs in the same branch is marked **Cycle**. Multiple matches can be expanded and opened individually.
- **File Functions** follows the active C/C++ editor. Click a function to jump to its definition. Functions appear in source order with their line numbers.

Quoted includes first try the including file's directory, followed by configured `systemConstants.includePaths` and workspace index matches. The tree shows literal include directives across conditional branches. Configure workspace search directories for your build layout in the [workspace settings guide](skills/c-definition-navigator/references/workspace-settings.md).

## Try the examples

Open [extension/demo](extension/demo) as a folder in VS Code.

| In this file | Try this |
| --- | --- |
| [Functions.csv](extension/demo/Functions.csv) | Ctrl+click `demo_scale` to open the implementation in `Helpers.c`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Ctrl+click the call to `header_gain` to open its `static inline` definition in `Helpers.h`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Ctrl+click `"Helpers.h"`, or expand `Helpers.h` in **Include Tree** to reach `detail/ScaleConfig.h`. |
| [Control.c](extension/demo/FC_Demo/Control.c) | Choose `demo_control` under **File Functions** to jump to its definition. |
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

在 VS Code 里从 VSIX 安装扩展。打开工程根目录后，可跳转到头文件和函数实现，或悬停查看工程常量。资源管理器里的 **Include Tree** 按层展示包含关系，**File Functions** 列出当前编辑器中的函数定义。[中文使用说明](extension/README.md)
