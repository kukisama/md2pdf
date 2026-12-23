const path = require('node:path');
const { tmpdir } = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { access, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { origin, prepareHtml } = require('./print-html.cjs');
const { prepareStyles } = require('./style-assets.cjs');
const { addMermaidResources } = require('./mermaid.cjs');

const exec = promisify(execFile);

async function printPdf(spec, root) {
  const executable = path.join(root, 'vendor', 'webview2', 'MarkdownPdf.exe');
  await access(executable).catch(() => {
    throw new Error('缺少 PDF 打印助手，请重新安装 Windows x64 VSIX。');
  });
  const job = await mkdtemp(path.join(tmpdir(), 'markdown-print-'));
  try {
    const document = path.join(job, 'document.html');
    const resources = {
      [`${origin}/document`]: { file: document, type: 'text/html; charset=utf-8' },
      [`${origin}/print.css`]: { file: path.join(__dirname, 'print.css'), type: 'text/css; charset=utf-8' }
    };
    const { styleUrls, unavailable, inlineStyle, linkStyle } = await prepareStyles(spec, job, resources);
    const { html, images, skipped, diagrams, omittedLinks, omittedMedia, omittedImageVariants } = await prepareHtml({ ...spec, styleUrls, inlineStyle, linkStyle });
    await writeFile(document, html);
    for (const [route, asset] of images) resources[origin + route] = asset;
    const required = [`${origin}/print.css`, ...styleUrls];
    const renderer = diagrams ? await addMermaidResources(spec.mermaid, resources) : undefined;
    await writeFile(path.join(job, 'job.json'), JSON.stringify({
      paper: spec.paper, landscape: spec.landscape, resources, required, renderer
    }));
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^WEBVIEW2_/i.test(key)) delete env[key];
    }
    try {
      await exec(executable, [job], {
        env, cwd: job, windowsHide: true, timeout: 90_000
      });
    } catch (error) {
      const detail = await readFile(path.join(job, 'error.txt'), 'utf8').catch(() => '');
      throw new Error(detail || (error.killed || error.code === 124 ? 'PDF 排版超时。' : `WebView2 打印助手退出 (${error.code ?? '未知状态'})。`));
    }
    const pdf = await readFile(path.join(job, 'result.pdf'));
    if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('打印引擎未返回有效的 PDF。');
    const { broken, failedDiagrams } = JSON.parse(await readFile(path.join(job, 'result.json'), 'utf8'));
    const warnings = [];
    if (skipped + broken) warnings.push(`${skipped + broken} 张图片未嵌入（远程、缺失或不支持）`);
    if (omittedImageVariants) warnings.push(`${omittedImageVariants} 个响应式图片候选未嵌入（远程、缺失或不支持）`);
    if (unavailable.size) warnings.push(`${unavailable.size} 项样式资源未嵌入（远程、缺失或不支持）`);
    if (omittedLinks) warnings.push(`${omittedLinks} 个链接仅保留文字（缺失、越界或不支持）`);
    if (omittedMedia) warnings.push(`${omittedMedia} 项交互或媒体元素不适用于静态 PDF`);
    if (diagrams && !renderer) warnings.push(`${spec.mermaid?.reason ?? '无法读取官方内置 Mermaid 预览脚本'}，${diagrams} 个图块以源码保留`);
    if (failedDiagrams) warnings.push(`${failedDiagrams} 个 Mermaid 图块未能渲染，已保留源码`);
    return { pdf, warnings };
  } finally {
    await rm(job, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}

module.exports = { printPdf };
