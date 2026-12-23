# md2pdf / 原生MD转PDF

[English](#english) · [简体中文](#简体中文)

## English

Export Markdown to PDF from the source editor or the built-in Markdown Preview in Visual Studio Code. The extension uses VS Code's built-in Markdown renderer and styles, then lays out the result for paper. It does not replace the preview or change your default editor.

### Requirements

- **Windows x64**, with desktop VS Code `1.143.0` or later in the `1.x` series and a local file or workspace. VS Code for the Web and remote sessions, including WSL and Remote SSH, are not supported.
- The built-in **Markdown Language Features** extension (`vscode.markdown-language-features`) must be enabled. Markdown Preview Enhanced is not required.
- **Microsoft Edge WebView2 Runtime** and **.NET Framework 4.8 or 4.8.1** must be installed. The extension does not bundle a browser or download a runtime. Chrome, Typora, Pandoc, Node.js, and the .NET SDK are not required to use the installed extension.

### Install and export

1. Install the Windows x64 `.vsix` from [GitHub Releases](https://github.com/kukisama/md2pdf/releases). In VS Code, use **Extensions → … → Install from VSIX…**. The extension ID is `KukisamaTeam.native-md2pdf`.
2. Open a Markdown file or its built-in preview. Click the **red export icon** in the editor toolbar, right-click the preview body, or use the Command Palette (`Ctrl+Shift+P`). In the current version, the command is labeled **导出为 PDF…** (“Export to PDF…”), and appears in the palette as **Markdown: 导出为 PDF…**. You can also use the context menu on a Markdown file in the Explorer.
3. Choose a destination. For a saved Markdown file, the default is a PDF with the same base name in the same folder. Export uses the current editor contents, including unsaved edits; it does not save or change the Markdown source.

| Setting | Default | Description |
| --- | --- | --- |
| `markdownPreviewPdf.paper` | `A4` | Paper size: `A4` or `Letter`. |
| `markdownPreviewPdf.landscape` | `false` | Set to `true` for landscape orientation, for example when exporting wide tables. |

### PDF output and limitations

- **Print layout.** The PDF uses the active VS Code theme, preview font settings, built-in styles, and supported local `markdown.styles`. Paper width and page breaks can differ from the scrolling preview. Long lines wrap without discarding text; table headers repeat across pages.
- **Math and diagrams.** Math uses VS Code's built-in math support. Mermaid diagrams use the built-in Mermaid renderer and are exported as static vector graphics, without preview controls. If a Mermaid block cannot be rendered, the extension retains its source and reports a warning.
- **Images.** Supported local images must resolve inside the document's workspace folder, or inside its parent folder when opened outside a workspace. Supported embedded images are also included. Remote, missing, out-of-scope, or unreadable images are replaced with a labeled placeholder.
- **Links and scripts.** HTTP(S), `mailto:`, same-document anchors and existing in-scope local paths are retained as links, regardless of the local target's file type. Local links require access to the target on the viewing machine and a PDF reader that allows them. Missing, out-of-scope or unsafe link targets become plain text without an embedding warning because links are not embedded resources. Export does not fetch remote resources, run document or third-party scripts, or reproduce interactive media; failures involving content expected to be embedded or rendered are reported.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| The export command is missing | Verify that md2pdf and the built-in Markdown Language Features extension are enabled. Open a local Markdown file or its built-in preview. If you just installed or updated the extension, run **Developer: Reload Window**. |
| The export reports a missing runtime | Verify that Microsoft Edge WebView2 Runtime and .NET Framework 4.8 or 4.8.1 are installed. |
| A diagram appears as source | Check whether it renders in the native preview. Run **Markdown: 检查 Mermaid 导出环境** (“Check Mermaid export environment”) for the detected VS Code version, built-in extension, and declared preview script. The extension resolves the script from the built-in extension's manifest, not from a fixed folder name. |
| An image is missing | Check the export warning, file path, workspace boundary, and whether the file opens. |

### Build and verify

On Windows x64, use Node.js 24 and a .NET SDK. Run `npm ci`, `npm test`, and `npm run package:win` from the extension directory. The first build may need to restore WebView2 SDK and .NET Framework reference assemblies. The package is written to `dist/`.

Run `npm run test:vscode` in an isolated VS Code profile, or pass a package path using `npm run test:vscode -- <path-to-vsix>`. Then run `python -X utf8 test/verify-pdf.py` with PyMuPDF installed to check the generated PDFs, including long-line wrapping, pagination, links, images, and Mermaid. Test outputs are written to `test-output/`.

## 简体中文

在 Visual Studio Code 中，从 Markdown 源码编辑器或内置预览导出 PDF。扩展复用 VS Code 内置的 Markdown 渲染器和样式，再按纸张排版，不替换预览，也不更改默认编辑器。

### 系统要求

- **Windows x64 桌面版**，使用 VS Code `1.143.0` 或后续 `1.x` 版本，并打开本地文件或工作区。不支持网页版 VS Code，以及 WSL、Remote SSH 等远程会话。
- 须启用内置的 **Markdown Language Features**（`vscode.markdown-language-features`），不需要安装 Markdown Preview Enhanced（Markdown 增强预览）。
- 须已安装 **Microsoft Edge WebView2 Runtime** 和 **.NET Framework 4.8 或 4.8.1**。扩展不打包浏览器，也不自动下载运行时。安装后使用不需要 Chrome、Typora、Pandoc、Node.js 或 .NET SDK。

### 安装与导出

1. 从 [GitHub Releases](https://github.com/kukisama/md2pdf/releases) 下载 Windows x64 包，在 VS Code 的**扩展 → … → 从 VSIX 安装…**中选择该文件。扩展 ID 是 `KukisamaTeam.native-md2pdf`。如果装过 `elk-local.markdown-preview-pdf` 测试包，两个 ID 不同；切换后可卸载旧包，避免出现两个导出入口。
2. 打开 Markdown 文件或内置预览。可点击编辑器右上角的**红色导出图标**，在预览正文右键选择 **导出为 PDF…**，或按 `Ctrl+Shift+P` 执行 **Markdown: 导出为 PDF…**。也可以在资源管理器里右键 Markdown 文件导出。
3. 选择保存位置。对已保存的 Markdown 文件，默认输出到源文件所在目录并使用同名 PDF。导出读取编辑器当前内容（含未保存的改动），不自动保存或修改源 Markdown。

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `markdownPreviewPdf.paper` | `A4` | 纸张尺寸，可选 `A4` 或 `Letter`。 |
| `markdownPreviewPdf.landscape` | `false` | 设为 `true` 可横向导出，例如用于宽表格。 |

### 输出效果与限制

- **打印版式。** PDF 沿用当前 VS Code 主题、预览字体设置、内置样式和受支持的本地 `markdown.styles`。纸张宽度与分页可能和滚动预览不同；长行折行但不截断文本，跨页表格重复表头。
- **公式与图表。** 公式使用 VS Code 内置的数学支持。Mermaid 由内置 Mermaid 渲染器绘制，输出为静态矢量图，不包含预览中的缩放控件。单个图块无法渲染时保留其源码，并在导出时提示。
- **图片。** 支持文档所在工作区内可解析的本地图片；工作区外单独打开文件时，范围限于源文件所在目录及其子目录。支持的内嵌图片也会保留。远程、缺失、越界或不可读取的图片会用文字占位。
- **链接与脚本。** 保留 HTTP(S)、`mailto:`、同文档锚点和范围内实际存在的本地路径链接，不限制本地目标的文件类型。文件链接需要阅读端能访问目标，且 PDF 阅读器允许打开。缺失、越界或不安全的链接目标会静默变为普通文字；链接并非内嵌资源，因此不会产生“未嵌入”提示。导出不抓取远程资源，不运行文档脚本或第三方预览脚本，不复刻交互媒体；仅对本应内嵌或渲染的内容报告失败。

### 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 找不到导出命令 | 确认原生MD转PDF和内置 Markdown Language Features 已启用，并打开本地 Markdown 文件或其内置预览。刚安装或升级时，可执行**开发人员: 重新加载窗口**。 |
| 提示缺少运行时 | 确认系统已安装 Microsoft Edge WebView2 Runtime 和 .NET Framework 4.8 或 4.8.1。 |
| 图表以源码显示 | 确认该图能在原生预览中绘制。运行 **Markdown: 检查 Mermaid 导出环境**，查看检测到的 VS Code 版本、内置扩展和清单声明的预览脚本。插件按内置扩展的清单找入口，不依赖固定的安装目录。 |
| 图片缺失 | 查看导出提示，检查路径、工作区范围以及文件能否正常打开。 |

### 构建与验证

在 Windows x64 开发环境中使用 Node.js 24 和 .NET SDK。在扩展目录运行 `npm ci`、`npm test`、`npm run package:win`。首次构建可能需要还原 WebView2 SDK 和 .NET Framework 引用程序集。安装包输出到 `dist/`。

执行 `npm run test:vscode` 在独立 VS Code 配置中运行测试，也可用 `npm run test:vscode -- <VSIX 文件路径>` 验证指定安装包。随后在安装了 PyMuPDF 的环境中运行 `python -X utf8 test/verify-pdf.py`，检查长行折行、分页、链接、图片及 Mermaid 导出。测试输出在 `test-output/`。

## License and references / 许可与参考

Licensed under the Apache License 2.0. The VSIX includes WebView2 SDK redistribution terms and third-party notices.

本扩展采用 Apache License 2.0。VSIX 随附 WebView2 SDK 再分发条款和第三方声明。

- [VS Code built-in Markdown renderer / 内置 Markdown 渲染命令](https://github.com/microsoft/vscode/blob/main/extensions/markdown-language-features/src/commands/renderDocument.ts)
- [Microsoft Edge WebView2 printing / WebView2 打印](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/print)
