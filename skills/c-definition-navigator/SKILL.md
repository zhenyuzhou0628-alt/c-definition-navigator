---
name: c-definition-navigator
description: Set up or troubleshoot a local VS Code extension that jumps from C/C++ calls or CSV function names to source definitions and shows constant values from headers, XML, ARXML, and generated reports.
---

# C Definition Navigator

Use the bundled VSIX to enable editor navigation. Use this skill for installation, workspace configuration, and troubleshooting missing or ambiguous results.

1. Find the workspace folder that contains the source and its build reports. Open that folder in VS Code so the extension can index both.
2. When installation is requested, check whether the VS Code CLI is available. Install the [bundled VSIX](assets/c-definition-navigator-0.3.0.vsix) with `code --install-extension <absolute-path-to-vsix>` and verify that `code --list-extensions --show-versions` lists `local-engineering.system-constants`. If the CLI is unavailable, use **Extensions: Install from VSIX…**.
3. For missing symbols, inspect one source reference and the actual definition or report entry. Apply the narrowest relevant setting in the [workspace settings guide](references/workspace-settings.md) while preserving the project's existing settings.
4. Verify one representative symbol in the editor. Use Ctrl+click or F12 for a function or constant definition and hover to see a constant value. Report the source file and, for multiple candidates, their paths.

A CSV function lookup can list same-name `static` definitions in different files. In C/C++ code, file-local functions are limited to the source and reachable includes. If a proprietary report needs an adapter, use a small representative entry and keep project files local.
