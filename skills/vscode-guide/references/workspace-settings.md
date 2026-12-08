# Workspace settings

Each root in a multi-root workspace has its own index. Set project paths relative to the root containing the source.

| Setting | When to use it |
| --- | --- |
| `systemConstants.functionInclude` | Limit source files scanned for definitions, direct calls, and includes. |
| `systemConstants.includePaths` | Search these directories in order after the source directory for quoted includes. Angled includes start with the configured directories. |
| `systemConstants.buildIncludeTraces` | Configure each recorded compiler trace by target name and translation unit. |
| `systemConstants.include` / `systemConstants.exclude` | Control the scanned ARXML, XML, header, and report sources or exclude stale output. |
| `systemConstants.textReportInclude` | Include text reports with `NAME = VALUE` records. |
| `systemConstants.symbolMap` / `systemConstants.symbolPrefixes` | Resolve generated constant names to XML names or paths. |
| `systemConstants.arxmlValueSet` / `systemConstants.xmlRules` | Select a variant value set or describe custom XML constant records. |

## Compiler include traces

Capture the compiler's standard error with GCC or Clang `-H`, using the original includes and defines. Keep one trace per source and target. The number of dots at the start of each line records the include depth. Use `directory` for the compiler working directory so relative header paths resolve correctly.

```json
{
  "systemConstants.includePaths": ["Source/Include", "Generated"],
  "systemConstants.buildIncludeTraces": [
    { "name": "Bench", "source": "Source/Main.c", "trace": "build/Bench/Main.includes", "directory": "." },
    { "name": "Road", "source": "Source/Main.c", "trace": "build/Road/Main.includes", "directory": "." }
  ]
}
```

**Show Build Include Tree** reads the saved trace. Refresh it by rebuilding with include tracing enabled. Workspace headers are clickable. External compiler headers appear with their recorded paths. **Show Include Tree** and **Show Included By** show indexed source relationships across conditional branches. The reverse tree follows uniquely resolved paths.

## Runnable links

The model is joined by `RUNNABLE-ENTITY/SYMBOL`. The extension reads `RTE_RUNNABLE_<SHORT-NAME>` from indexed headers when its value is the Runnable symbol. Keep generated headers in the workspace index. Project-specific generator names or variants may require additional mapping.

## Inactive code contrast

VSCode-Guide contributes display defaults. The language service determines inactivity from preprocessor definitions, includes, and the active build configuration. If a system constant comes from a generated header, give the language service the same include paths and defines used in the build.

| Language service | Settings |
| --- | --- |
| Microsoft C/C++ | `C_Cpp.inactiveRegionOpacity` defaults to `0.78`; `C_Cpp.inactiveRegionBackgroundColor` defaults to `#80808033`. The C/C++ extension applies them when `C_Cpp.dimInactiveRegions` is enabled. |
| clangd | `clangd.inactiveRegions.useBackgroundHighlight` defaults to `true`. Set `clangd.inactiveRegions.background` in `workbench.colorCustomizations` for a custom shade. If you use opacity mode, `clangd.inactiveRegions.opacity` defaults to `0.78`. |

Explicit user and workspace values take priority over these defaults.
