const vscode = require('vscode');
const path = require('node:path');
const { writeFile, rename, rm } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { printPdf } = require('./print-pdf.cjs');
const { mermaidId, findMermaid } = require('./mermaid.cjs');
const { previewTheme } = require('./preview-theme.cjs');

const command = 'markdownPreviewPdf.export';
const previewId = 'vscode.markdown.preview.editor';
const sidePreviewId = 'mainThreadWebview-markdown.preview';
const isMarkdown = document => document?.languageId === 'markdown';

async function sourceDocument(uri) {
  if (uri instanceof vscode.Uri && ['file', 'untitled'].includes(uri.scheme)) {
    return vscode.workspace.openTextDocument(uri);
  }
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (input instanceof vscode.TabInputCustom && input.viewType === previewId) {
    return vscode.workspace.openTextDocument(input.uri);
  }
  if (input instanceof vscode.TabInputWebview && input.viewType === sidePreviewId) {
    // The dynamic preview has no public URI in its tab input. The built-in
    // command resolves the exact source and returns the editor it reveals.
    return (await vscode.commands.executeCommand('markdown.showSource'))?.document;
  }
  if (input instanceof vscode.TabInputWebview || input instanceof vscode.TabInputCustom) return;
  return vscode.window.activeTextEditor?.document;
}

async function previewSpec(document) {
  const native = vscode.extensions.getExtension('vscode.markdown-language-features');
  const math = vscode.extensions.getExtension('vscode.markdown-math');
  if (!native) throw new Error('未找到 VS Code 内置 Markdown 扩展。');
  await native.activate();
  const html = await vscode.commands.executeCommand('markdown.api.render', document);
  if (typeof html !== 'string') throw new Error('内置 Markdown 渲染器未返回 HTML。');
  const styles = [native, math].filter(Boolean).flatMap(extension =>
    (extension.packageJSON.contributes?.['markdown.previewStyles'] ?? []).map(relative => ({
      root: extension.extensionPath, relative
    }))
  );
  if (!styles.length) throw new Error('未找到 VS Code 内置 Markdown 预览样式。');

  const config = vscode.workspace.getConfiguration('markdown.preview', document.uri);
  const editor = vscode.workspace.getConfiguration('editor', { uri: document.uri, languageId: 'markdown' });
  const pdf = vscode.workspace.getConfiguration('markdownPreviewPdf', document.uri);
  const workspace = vscode.workspace.getWorkspaceFolder(document.uri)?.uri;
  const workspacePath = workspace?.scheme === 'file' ? workspace.fsPath : undefined;
  const documentPath = document.uri.scheme === 'file' ? document.uri.fsPath : undefined;
  for (const relative of vscode.workspace.getConfiguration('markdown', document.uri).get('styles', [])) {
    styles.push({ root: workspacePath || (documentPath && path.dirname(documentPath)), relative, custom: true });
  }
  return {
    html, styles, theme: await previewTheme(vscode), wordWrap: editor.get('wordWrap') !== 'off',
    mermaid: /\bmermaid\b/i.test(html) ? await findMermaid(vscode.extensions.getExtension(mermaidId)) : undefined,
    title: path.basename(document.fileName),
    documentPath, workspacePath,
    fontSize: config.get('fontSize'),
    fontFamily: config.get('fontFamily'),
    lineHeight: config.get('lineHeight'),
    codeFont: editor.get('fontFamily'),
    paper: pdf.get('paper'),
    landscape: pdf.get('landscape') === true
  };
}

async function exportDocument(document, target, extensionPath) {
  const result = await printPdf(await previewSpec(document), extensionPath);
  // Stage next to the destination so failed output never truncates an existing PDF.
  const staging = path.join(path.dirname(target.fsPath), `.mdpdf-${randomUUID()}.tmp`);
  try {
    await writeFile(staging, result.pdf, { flag: 'wx' });
    await rename(staging, target.fsPath);
  } finally {
    await rm(staging, { force: true });
  }
  return { target: target.fsPath, warnings: result.warnings };
}

function activate(context) {
  let busy = false;
  const diagnostics = vscode.window.createOutputChannel('md2pdf');
  context.subscriptions.push(diagnostics, vscode.commands.registerCommand('markdownPreviewPdf.mermaidDiagnostics', async () => {
    const builtin = vscode.extensions.getExtension(mermaidId);
    const found = await findMermaid(builtin);
    diagnostics.clear();
    diagnostics.appendLine(`VS Code: ${vscode.version}; md2pdf: ${context.extension.packageJSON.version}`);
    diagnostics.appendLine(`Mermaid: ${mermaidId}; extension version: ${builtin?.packageJSON.version ?? '不可见'}`);
    diagnostics.appendLine(`markdown.previewScripts: ${JSON.stringify(found.declared ?? [])}`);
    diagnostics.appendLine(`查找结果: ${found.reason ?? '已定位清单入口（尚未执行绘制）'}`);
    diagnostics.show(true);
  }));
  context.subscriptions.push(vscode.commands.registerCommand(command, async uri => {
    if (busy) {
      void vscode.window.showInformationMessage('正在导出 Markdown PDF。');
      return;
    }
    busy = true;
    try {
      if (process.platform !== 'win32' || process.arch !== 'x64' || vscode.env.remoteName) {
        throw new Error('当前安装包仅支持 Windows x64 本地工作区。');
      }
      const document = await sourceDocument(uri);
      if (!isMarkdown(document) || !['file', 'untitled'].includes(document.uri.scheme)) {
        void vscode.window.showWarningMessage('请打开本地 Markdown 文档或内置 Markdown 预览。');
        return;
      }
      const name = `${path.parse(document.fileName).name}.pdf`;
      const folder = document.uri.scheme === 'file' ? path.dirname(document.uri.fsPath) : require('node:os').homedir();
      const picked = await vscode.window.showSaveDialog({
        title: '导出 Markdown 为 PDF', defaultUri: vscode.Uri.file(path.join(folder, name)),
        filters: { PDF: ['pdf'] }, saveLabel: '导出'
      });
      if (!picked) return;
      if (picked.scheme !== 'file' || path.extname(picked.fsPath).toLowerCase() !== '.pdf') {
        throw new Error('请选择本地 .pdf 输出文件。');
      }
      const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '正在导出 Markdown PDF' },
        () => exportDocument(document, picked, context.extensionPath));
      const note = result.warnings.length ? `（${result.warnings.join('；')}）` : '';
      void vscode.window.showInformationMessage(`已导出 ${path.basename(result.target)}${note}`, '打开 PDF')
        .then(choice => choice === '打开 PDF' && vscode.env.openExternal(picked));
      return result;
    } catch (error) {
      void vscode.window.showErrorMessage(`Markdown PDF 导出失败：${error.message}`);
    } finally {
      busy = false;
    }
  }));

  return { exportDocument: (document, target) => exportDocument(document, target, context.extensionPath), sourceDocument };
}

module.exports = { activate };
