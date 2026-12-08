---
name: vscode-guide
description: Set up or troubleshoot VSCode-Guide for embedded C/C++ navigation, references and call hierarchy, forward and reverse include trees, compiler include traces, and AUTOSAR Runnable links.
---

# VSCode-Guide

Use the bundled extension for editor navigation. Keep the build and generated files in the local workspace.

1. Open the folder that contains the C/C++ source and generated reports. For an installation request, install the [bundled 0.5.1 VSIX](assets/vscode-guide-0.5.1.vsix) with `code --install-extension <absolute-path-to-vsix>` or **Extensions: Install from VSIX…**. Check that the installed extension ID is `local-engineering.system-constants`.
2. Use **Find References** or **Show Call Hierarchy** on a symbol. A configured C/C++ language service provides semantic results. A source scan can locate names and direct calls. Use **Show Included By** on a header to follow its includers.
3. For **Show Build Include Tree**, obtain a GCC/Clang `-H` trace from the actual compile flags for one translation unit and target. Configure its source, trace file, and working directory in the [workspace settings guide](references/workspace-settings.md).
4. Press F12 on a Runnable's `SHORT-NAME` or `SYMBOL` in ARXML. Use **Show Runnable Links** on the C symbol to see its model, generated alias, and implementation. Investigate one concrete model record and generated alias when an expected link is missing.
5. For inactive code contrast, verify that the active language service detects the expected branch in the current build. Inspect explicit settings according to the [inactive code settings](references/workspace-settings.md#inactive-code-contrast) when the published defaults have no visible effect.

Verify the requested action on a representative file. Report its resolved path and any ambiguous candidates.
