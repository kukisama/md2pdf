const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFile, writeFile, mkdir, cp, rename } = require('node:fs/promises');
const vscode = require('vscode');
const { chromium } = require('playwright-core');
const manifest = require('../package.json');

const code = 'CodeStart' + 'Ab01234567'.repeat(800) + 'CodeEnd';
const inline = 'InlineStart' + 'Cd01234567'.repeat(100) + 'InlineEnd';
const url = 'https://example.invalid/' + 'Ef01234567'.repeat(90) + '/UrlEnd';
const cell = 'CellStart' + 'Gh01234567'.repeat(60) + 'CellEnd';
const table = ['| TableHeadA | TableHeadB | WideColumn |', '| --- | --- | --- |',
  `| Row000 | \`${cell}\` | 中文单元格 |`,
  ...Array.from({ length: 95 }, (_, i) => `| Row${String(i + 1).padStart(3, '0')} | 文本 ${i + 1} | 短的说明 |`)].join('\n');
const markdown = [
  '# 长行打印回归', '[跳到结束](#结束标记)', `正文内联：\`${inline}\``, `<${url}>`,
  '> 引用内的 **粗体** 与 *斜体*。', '1. 有序项目\n   - 嵌套项目', '## 代码测试',
  `\`\`\`javascript\nconst first = true;\n    indentFour();\n        indentEight();\nconst giant = "${code}";\n` +
    Array.from({ length: 120 }, (_, i) => `const code${String(i).padStart(3, '0')} = true;`).join('\n') + '\n```',
  '## 表格测试', table, '## 图片与数学',
  '![本地图片](./图片%20目录/宽图.svg)\n\n![根目录图片](/图片%20目录/宽图.svg)\n\n![无网络图](https://example.invalid/no.png)',
  '$$\n\\frac{1}{2} + x^2\n$$',
  '<script>THISSCRIPTMUSTNOTAPPEAR</script>', '## 结束标记', 'FinalMarkerHere'
].join('\n\n');

function waitForActiveWebview() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      events.dispose();
      reject(new Error('内置侧栏预览未成为活动标签。'));
    }, 5000);
    const check = () => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      if (input instanceof vscode.TabInputWebview) {
        clearTimeout(timer);
        events.dispose();
        resolve(input);
      }
    };
    const events = vscode.Disposable.from(vscode.window.tabGroups.onDidChangeTabs(check), vscode.window.tabGroups.onDidChangeTabGroups(check));
    check();
  });
}

async function observePreview(expectedKind) {
  const browser = await chromium.connectOverCDP(process.env.MDPDF_PREVIEW_CDP, { timeout: 10000 });
  try {
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      for (const page of browser.contexts().flatMap(context => context.pages())) {
        for (const frame of page.frames()) {
          const sample = await frame.evaluate(() => {
            if (!document.getElementById('fidelity-preview-marker') || !document.fonts || document.fonts.status !== 'loaded') return;
            const code = [...document.querySelectorAll('code')].find(node => node.textContent === 'InlineCodeFidelity');
            const fixture = document.getElementById('fidelity-css');
            const image = document.querySelector('img[alt="本地矢量图"]');
            if (!code || !fixture || !image?.naturalWidth) return;
            const c = getComputedStyle(code);
            const f = getComputedStyle(fixture);
            return { codeBackground: c.backgroundColor, codeColor: c.color, codeRadius: c.borderRadius,
              codeFont: c.fontFamily, cssColor: f.color, cssBackground: f.backgroundColor,
              editorBackground: getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-background').trim(),
              themeKind: document.body.dataset.vscodeThemeKind, imageWidth: image.naturalWidth,
              fontSize: c.fontSize };
          }).catch(() => undefined);
          if (sample?.themeKind === expectedKind && sample.codeRadius === '4px' && sample.cssColor === 'rgb(128, 54, 95)') return sample;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('未在真实 VS Code Markdown Webview 读到样式夹具。');
  } finally {
    await browser.close();
  }
}

async function run() {
  const project = process.env.MDPDF_TEST_PROJECT;
  const out = path.join(project, 'test-output');
  const workspace = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const svgDir = path.join(workspace, '图片 目录');
  await mkdir(svgDir, { recursive: true });
  await writeFile(path.join(svgDir, '宽图.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="500" viewBox="0 0 1800 500"><rect width="1800" height="500" fill="#299b8d"/><circle cx="900" cy="250" r="145" fill="#fff"/></svg>');
  await writeFile(path.join(svgDir, '损坏.png'), 'not a PNG');
  const input = vscode.Uri.file(path.join(workspace, '长行回归.md'));
  await writeFile(input.fsPath, `${markdown}\n`);

  const extension = vscode.extensions.getExtension(`${manifest.publisher}.${manifest.name}`);
  assert.ok(extension);
  assert.equal(path.resolve(extension.extensionPath).toLowerCase(), path.resolve(process.env.MDPDF_EXPECTED_EXTENSION).toLowerCase());
  const api = await extension.activate();
  const document = await vscode.workspace.openTextDocument(input);
  const expected = await vscode.commands.executeCommand('markdown.api.render', document);
  assert.ok(expected.includes('id="长行打印回归"') && expected.includes('hljs-keyword') && expected.includes('class="katex'));

  await vscode.window.showTextDocument(document);
  assert.equal((await api.sourceDocument()).uri.toString(), input.toString());
  await vscode.commands.executeCommand('vscode.openWith', input, 'vscode.markdown.preview.editor');
  const nativePreview = vscode.window.tabGroups.activeTabGroup.activeTab.input;
  assert.equal(nativePreview.viewType, 'vscode.markdown.preview.editor');
  assert.equal((await api.sourceDocument()).uri.toString(), input.toString());
  await vscode.window.showTextDocument(document);
  await vscode.commands.executeCommand('markdown.showPreviewToSide', input);
  const sidePreview = await waitForActiveWebview();
  console.log(`MDPDF_SIDE_VIEW ${sidePreview.viewType}`);
  assert.equal((await api.sourceDocument()).uri.toString(), input.toString());

  const edit = new vscode.WorkspaceEdit();
  edit.insert(input, document.positionAt(document.getText().length), '\nUnsavedBufferMarker\n');
  assert.ok(await vscode.workspace.applyEdit(edit));
  const save = name => vscode.Uri.file(path.join(out, name));
  const portrait = await api.exportDocument(document, save('长行回归.pdf'));
  assert.equal(portrait.warnings.length, 1, JSON.stringify(portrait.warnings));
  assert.match(portrait.warnings[0], /^1 张图片未嵌入/);
  assert.equal((await readFile(input.fsPath, 'utf8')).includes('UnsavedBufferMarker'), false);

  const cfg = vscode.workspace.getConfiguration('markdownPreviewPdf', input);
  await cfg.update('landscape', true, vscode.ConfigurationTarget.Workspace);
  await cfg.update('paper', 'Letter', vscode.ConfigurationTarget.Workspace);
  await api.exportDocument(document, save('长行回归-Letter横向.pdf'));
  await cfg.update('landscape', undefined, vscode.ConfigurationTarget.Workspace);
  await cfg.update('paper', undefined, vscode.ConfigurationTarget.Workspace);

  const corruptInput = vscode.Uri.file(path.join(workspace, '图片异常.md'));
  await writeFile(corruptInput.fsPath, '# 图片异常\n\n![损坏图片](./图片%20目录/损坏.png)\n');
  const corrupt = await vscode.workspace.openTextDocument(corruptInput);
  const corruptResult = await api.exportDocument(corrupt, save('图片异常.pdf'));
  assert.match(corruptResult.warnings.join(''), /^1 张图片未嵌入/);

  for (const [name, warnings] of [['公开样例指南', []], ['双图表回归', ['1 个链接仅保留文字（缺失、越界或不支持）']]]) {
    const fixture = path.join(project, 'test', 'fixtures', `${name}.md`);
    const sourceBefore = await readFile(fixture);
    const sample = await vscode.workspace.openTextDocument(vscode.Uri.file(fixture));
    assert.deepEqual((await api.exportDocument(sample, save(`${name}.pdf`))).warnings, warnings);
    assert.deepEqual(await readFile(fixture), sourceBefore);
  }

  const brokenDiagram = vscode.Uri.file(path.join(workspace, 'Mermaid异常.md'));
  await writeFile(brokenDiagram.fsPath, '# Mermaid mixed\n\n```mermaid\nnot-a-diagram InvalidSourceMarker\n```\n\n```mermaid\nsequenceDiagram\n    participant A as HealthyNode\n    A->>A: HealthyArrow\n```\n\n<script>THISSCRIPTMUSTNOTAPPEAR</script>\n');
  const mixed = await vscode.workspace.openTextDocument(brokenDiagram);
  assert.deepEqual((await api.exportDocument(mixed, save('Mermaid异常.pdf'))).warnings, ['1 个 Mermaid 图块未能渲染，已保留源码']);

  const { findMermaid, mermaidId } = require(path.join(extension.extensionPath, 'src', 'mermaid.cjs'));
  const { printPdf } = require(path.join(extension.extensionPath, 'src', 'print-pdf.cjs'));
  const builtin = vscode.extensions.getExtension(mermaidId);
  const resolved = await findMermaid(builtin);
  assert.ok(resolved.entries?.length, resolved.reason);
  const [entry] = resolved.entries;
  const relocated = path.join(workspace, 'MermaidFixture');
  const moved = path.join(relocated, 'webview-out');
  await mkdir(relocated);
  await cp(path.join(resolved.root, ...entry.segments.slice(0, -1)), moved, { recursive: true });
  if (entry.segments.at(-1) !== 'markdown-preview.js') {
    await rename(path.join(moved, entry.segments.at(-1)), path.join(moved, 'markdown-preview.js'));
  }
  const alternate = await findMermaid({
    id: mermaidId, extensionPath: relocated, extensionUri: vscode.Uri.file(relocated),
    packageJSON: { contributes: { 'markdown.previewScripts': [{ path: './webview-out/markdown-preview.js', type: 'module' }] } }
  });
  const movedPdf = await printPdf({ title: 'Relocated Mermaid renderer', styles: [], mermaid: alternate,
    html: '<pre><code class="language-mermaid">flowchart LR\nA[RelocatedNode] --&gt; B[SecondNode]</code></pre>' }, extension.extensionPath);
  assert.deepEqual(movedPdf.warnings, []);
  await writeFile(save('Mermaid入口迁移.pdf').fsPath, movedPdf.pdf);

  const fixtures = path.join(workspace, 'fidelity');
  await cp(path.join(project, 'test', 'fixtures', 'fidelity'), fixtures, { recursive: true });
  const fidelityInput = vscode.Uri.file(path.join(fixtures, '花式格式验收.md'));
  const fidelity = await vscode.workspace.openTextDocument(fidelityInput);
  const styles = vscode.workspace.getConfiguration('markdown', fidelityInput);
  await styles.update('styles', ['fidelity/preview.css'], vscode.ConfigurationTarget.Workspace);
  await vscode.commands.executeCommand('vscode.openWith', fidelityInput, 'vscode.markdown.preview.editor');
  const light = await observePreview('vscode-light');
  assert.equal(light.themeKind, 'vscode-light');
  assert.equal(light.imageWidth, 240);
  assert.deepEqual((await api.exportDocument(fidelity, save('花式格式验收.pdf'))).warnings, []);
  assert.deepEqual((await api.exportDocument(fidelity, save('花式格式验收-重复.pdf'))).warnings, []);
  const workbench = vscode.workspace.getConfiguration('workbench');
  await workbench.update('colorTheme', 'Dark 2026', vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('markdown.showPreview', fidelityInput);
  const dark = await observePreview('vscode-dark');
  assert.equal(dark.themeKind, 'vscode-dark');
  assert.notEqual(dark.codeBackground, light.codeBackground);
  assert.deepEqual((await api.exportDocument(fidelity, save('花式格式验收-深色.pdf'))).warnings, []);
  await writeFile(save('原生预览样式.json').fsPath, JSON.stringify({ light, dark, localLink: pathToFileURL(path.join(fixtures, '附录.txt')).href }));
  console.log(`MDPDF_NATIVE_STYLE light=${JSON.stringify(light)} dark=${JSON.stringify(dark)}`);
  await writeFile(save('越界图片.svg').fsPath, '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="30"><text x="5" y="23">OUT_OF_SCOPE_IMAGE</text></svg>');
  const securityInput = vscode.Uri.file(path.join(fixtures, '资源安全边界.md'));
  await writeFile(securityInput.fsPath, '# 资源安全边界\n\n' +
    '![远程图片](https://example.invalid/blocked.png)\n\n![越界图片](../../越界图片.svg)\n\n' +
    '<style>.offline-proof { background-image: url("https://example.invalid/blocked.svg"); }</style>\n\n' +
    '<p class="offline-proof" onclick="this.textContent=\'HANDLER_RAN\'">SafeBodyFidelity</p>\n\n' +
    '<script>document.body.textContent="DOCUMENT_SCRIPT_RAN"</script>\n\n' +
    '<iframe src="https://example.invalid/frame"></iframe>\n\n' +
    '<a href="javascript:void(0)">DisabledLinkFidelity</a>\n');
  const safety = await api.exportDocument(await vscode.workspace.openTextDocument(securityInput), save('资源安全边界.pdf'));
  assert.deepEqual(safety.warnings, [
    '2 张图片未嵌入（远程、缺失或不支持）', '1 项样式资源未嵌入（远程、缺失或不支持）',
    '1 个链接仅保留文字（缺失、越界或不支持）', '1 项交互或媒体元素不适用于静态 PDF'
  ]);
  await vscode.commands.executeCommand('markdownPreviewPdf.mermaidDiagnostics');
  await writeFile(path.join(out, 'expectations.json'), JSON.stringify({ code, inline, url, cell }));
  // Revert the test-only dirty fixture without modifying its original bytes.
  await vscode.window.showTextDocument(document);
  await vscode.commands.executeCommand('workbench.action.files.revert');
  console.log(`MDPDF_VSCODE_OK ${vscode.version} ${extension.extensionPath}`);
}

module.exports = { run };
