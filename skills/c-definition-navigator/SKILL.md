---
name: c-definition-navigator
description: Set up or troubleshoot C Definition Navigator in VS Code for header jumps, nested include trees, current-file function lists, C/C++ and CSV definition links, and constants from headers or generated reports.
---

# C Definition Navigator

Use the bundled VSIX to enable editor navigation. Use this skill for installation, workspace configuration, and troubleshooting missing or ambiguous results.

1. Find the workspace folder that contains the source and its build reports. Open that folder in VS Code so the extension can index both.
2. When installation is requested, check whether the VS Code CLI is available. Install the [bundled VSIX](assets/c-definition-navigator-0.4.0.vsix) with `code --install-extension <absolute-path-to-vsix>` and verify that `code --list-extensions --show-versions` lists `local-engineering.system-constants`. If the CLI is unavailable, use **Extensions: Install from VSIX…**.
3. For a missing header, check the literal include path, then the source file's directory and the ordered `systemConstants.includePaths` entries in the [workspace settings guide](references/workspace-settings.md). For a missing symbol, inspect one reference and an actual definition or report entry before changing workspace settings.
4. Verify the relevant editor action. Ctrl+click or F12 opens a header or definition, **Show Include Tree** pins the source in Explorer, and **File Functions** lists definitions from the active editor. Hover over a constant to see its value and report origin.

A CSV function lookup can list same-name `static` definitions in different files. In C/C++ code, file-local functions are limited to the source and reachable includes. If a proprietary report needs an adapter, use a small representative entry and keep project files local.
