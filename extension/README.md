# VSCode-Guide

在 VS Code 打开包含 C/H 文件和配置、编译输出的**工程根目录**。在 C 或 C++ 文件里把鼠标放到常量名上，可查看值或定义表达式及来源。按 **Ctrl+点击** 或 **F12** 跳到定义。多处定义由 VS Code 展示候选来源，也可右键选择 **跳转到常量来源**。macOS 通常用 **Cmd+点击**。

## 函数定义跳转

在 C/C++ 代码中的函数调用处，或 CSV 表中的函数名上，使用 **Ctrl+点击** 或 **F12** 跳到有函数体的实现。示例工程的 `Control.c` 和 `Functions.csv` 都可以从 `demo_scale` 跳到 `Helpers.c`。

- 在 C/C++ 调用处，同文件的 `static` 实现优先，其次匹配通过工程内 `#include` 可找到的实现。CSV 里的名称可查到工程中不同文件的私有函数，重名时提供候选位置。
- 识别常见 C 函数、AUTOSAR 中通过 `FUNC(...)` 写出的定义，以及部分 C++ 函数定义。索引从源码识别函数体，不求值预处理条件，也不做 C++ 重载推导或函数指针求值。项目已配置的 C/C++ 语言服务可以同时提供编译语义导航。
- 可用 `systemConstants.functionInclude` 缩小索引范围，例如 `**/Source/**/*.{c,h}`。如果检索不到定义，请确认实现文件位于已打开的工程根目录内，同时符合文件筛选。

## 头文件跳转与侧栏

- 对着 `#include "xxx.h"` 或 `#include <xxx.h>` 中的文件名按 **Ctrl+点击** 或 **F12**，可跳到找到的头文件。若同名文件有多个，F12 可查看候选。
- 在资源管理器右键某个源码文件，选择 **Show Include Tree**。侧栏的 **Include Tree** 以该文件为根，展开一项可查看它进一步包含的文件。同一个文件下，同一头文件只显示一次。递归循环和未解析的路径会标注出来。
- 侧栏的 **File Functions** 按源码顺序列出当前编辑器的函数定义和行号，点击即可定位。
- 工程使用额外的头文件目录时，把它们按搜索顺序填写在 `systemConstants.includePaths`，路径相对于工程根目录。包含树展示源码里的字面量指令，条件编译的分支都会显示。

## 引用、构建依赖和 Runnable

- 把光标放到 C/C++ 符号上，运行 **VSCode-Guide: Find References** 或 **VSCode-Guide: Show Call Hierarchy**。结果出现在 **Code Relationships**。有语言服务时使用语义结果，回退时界面会标为同名匹配或源码直接调用。
- 右键头文件选 **Show Included By**，展开反向包含关系，点击结果可跳到该文件中首次匹配的 `#include` 行。同名头文件无法唯一解析时，可在正向包含树查看候选。
- 右键源文件选 **Show Build Include Tree**，选择该源文件的构建目标。扩展读取 `systemConstants.buildIncludeTraces` 配置的 GCC/Clang `-H` 记录。示例 `VariantProbe.c` 提供 Bench 和 Road 两份记录。
- 在 ARXML 的 Runnable 名称或 `SYMBOL` 上按 F12，可以跳到 C 实现。在 C 函数名或已索引的 `RTE_RUNNABLE_*` 别名上运行 **Show Runnable Links**，可打开 ARXML、生成头文件别名和 C 实现。

## 停用分支灰显

对 C/C++ IntelliSense 或 clangd 判定为停用的 `#if` 分支，扩展提供更明显的中性灰底。微软 C/C++ 模式下，停用文字的默认不透明度为 `0.78`，代码更容易读。你在用户或工作区设置中填写的颜色和不透明度优先。

灰显随当前构建的预处理宏变化。系统常量参与条件编译时，语言服务需要读到相应的编译参数或生成头文件。

## 安装与试用

1. 在 VS Code 按 **Ctrl+Shift+P**，搜索 **Install from VSIX**（**从 VSIX 安装**），选择 `vscode-guide-0.5.2.vsix`。
2. 用 **打开文件夹** 打开工程根目录。有多个工作区文件夹时，各文件夹独立索引，C 文件与对应的构建产物应放在同一个工作区文件夹下。
3. 试用自带的 `demo` 时，请直接打开 `demo` 文件夹，再打开 `FC_Demo/Control.c`。例如在 `DEMO_BUILD_REVISION` 上悬停会显示 `42`，F12 会跳到 `bin/BuildReport.html` 中的名称。

## 支持的来源

| 来源 | 识别范围 |
| --- | --- |
| C/C++ 头文件 | 有值的对象式 `#define`、单行的简单标量 `const`。显示源码表达式和所在的预处理条件，例如 `#if` 或 `#else`。现有 C/C++ 语言服务可以继续提供正常的代码导航。 |
| XML / ARXML | 常见的 `SYSTEM-CONSTANT`、`SW-SYSTEMCONST` 和标量 `CONSTANT-SPECIFICATION` 等。AUTOSAR 值集通过全路径关联定义，悬停标出各赋值所属的值集。 |
| HTML 编译报告 | 带列标题的表格，例如 `Symbol` / `Resolved Value` 或 `常量名称` / `值`。打开目标时定位到报告的 HTML 源码。 |
| LOG / MAP 等文本报告 | 使用 `systemConstants.textReportInclude` 指定文件，读取每行形如 `NAME = VALUE` 或 `NAME: VALUE` 的记录。 |

扩展在本地读取工作区文件。生成或更新的文件在文件系统通知到达后会自动纳入索引。若工具在 VS Code 监听范围外重建了产物，可运行 **工程常量导航：重建工程索引**。跳过的文件和读取错误可在 **输出 → 工程常量导航** 查看。单文件索引上限为 32 MiB。

工程工具的专有常量格式需要根据脱敏样例适配。头文件显示定义表达式，编译器求值、活动预处理分支和专用二进制 `.bin` 数据格式需要实际构建信息。生成目录名为 `bin` 时，其中支持的文本产物可直接索引。

## 按工程配置

常见格式使用默认设置即可。下面是一份可按工程修改的 `.vscode/settings.json`。如果工程中有多套历史构建产物，可将 `include` 限定到当前构建输出和源码目录，或在 `exclude` 中排除其他变体目录。

```json
{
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

- `symbolMap` 中的显式映射优先，其次匹配同名记录。未找到同名记录时才尝试移除 `symbolPrefixes` 中的前缀。
- `arxmlValueSet` 可填写完整的 AUTOSAR 路径或唯一的值集短名称。留空时，悬停列出工程中的可见赋值，便于比较变体；扩展不会自动推断当前编译变体。
- 示例 XML 规则适配 `<SYSVAR id="DEMO_LIMIT"><DATA><DEFAULT>1200</DEFAULT></DATA></SYSVAR>`。元素名和字段路径区分大小写。需要扫描其他扩展名的文本报告时，请把其 glob 填入 `textReportInclude`。

## 开发

在扩展目录运行 `node --test test/index.test.js` 验证解析逻辑。运行 `python scripts/package.py` 生成可离线安装的 VSIX。打包脚本使用 Python 标准库。

- [AUTOSAR Generic Structure Template](https://www.autosar.org/fileadmin/standards/R24-11/FO/AUTOSAR_FO_TPS_GenericStructureTemplate.pdf#page=275)
- [VS Code 安装 VSIX 的文档](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix)
