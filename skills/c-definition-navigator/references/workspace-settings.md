# Workspace settings

Apply these settings in the VS Code workspace folder containing the C source. Each folder in a multi-root workspace has its own index. Use `/` in glob patterns and file paths.

| Setting | When to use it |
| --- | --- |
| `systemConstants.functionInclude` | Limit function definitions to the active source tree. The default covers common C/C++ source and header extensions. |
| `systemConstants.include` | Limit header, XML/ARXML, and HTML constant sources to the directories used by the current build. |
| `systemConstants.exclude` | Exclude stale build trees or unrelated paths from both indexes. |
| `systemConstants.textReportInclude` | Include a text report containing one `NAME = VALUE` or `NAME: VALUE` entry per line. |
| `systemConstants.symbolMap` | Map a C symbol to a different XML short name or a full AUTOSAR path. |
| `systemConstants.symbolPrefixes` | Strip a generated prefix when a direct name match is missing. |
| `systemConstants.arxmlValueSet` | Select an AUTOSAR value set by full path or unique short name. Leave empty to see the scanned assignments. |
| `systemConstants.xmlRules` | Adapt XML records using a case-sensitive element name and relative field paths. Prefix attributes with `@`. |

This example includes a rule for XML records shaped like `<SYSVAR id="VEHICLE_LIMIT"><DATA><DEFAULT>90</DEFAULT></DATA></SYSVAR>`.

```json
{
  "systemConstants.functionInclude": "**/Source/**/*.{c,h}",
  "systemConstants.textReportInclude": "**/bin/Constants.log",
  "systemConstants.symbolPrefixes": ["Rte_SysConst_"],
  "systemConstants.symbolMap": {
    "APP_SPEED_LIMIT": "/Powertrain/VehicleSpeedLimit"
  },
  "systemConstants.arxmlValueSet": "/Variants/Road",
  "systemConstants.xmlRules": [
    { "element": "SYSVAR", "name": "@id", "value": "DATA/DEFAULT" }
  ]
}
```

An HTML report needs recognizable columns such as `Symbol` and `Resolved Value`. For a missing definition, check that the workspace folder contains the actual implementation with a function body. For a missing or stale value, check the report glob and the selected build variation. Files larger than 32 MiB are skipped. Use the extension's Output channel to see skipped files or run its rebuild command (`systemConstants.rebuildIndex`) after regenerating the reports.
