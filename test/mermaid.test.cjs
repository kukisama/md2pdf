const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { mermaidId, findMermaid, addMermaidResources } = require('../src/mermaid.cjs');
const { origin, prepareHtml } = require('../src/print-html.cjs');

test('resolves official preview contributions without fixed entry names or paths', async t => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'mdpdf-mermaid-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'extension');
  for (const file of ['markdown-preview-out/index.js', 'webview-out/markdown-preview.js', 'webview-out/chunks/diagram.mjs', 'webview-out/notice.txt', 'outside.js']) {
    const absolute = path.join(root, file);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, '');
  }
  await writeFile(path.join(tmp, 'outside.js'), '');
  const extension = scripts => ({ id: mermaidId, extensionUri: { scheme: 'file' }, extensionPath: root,
    packageJSON: { contributes: { 'markdown.previewScripts': scripts } } });
  const previous = await findMermaid(extension([{ path: './markdown-preview-out/index.js', type: 'module' }]));
  assert.deepEqual(previous.entries[0], { segments: ['markdown-preview-out', 'index.js'], module: true });
  const current = await findMermaid(extension([{ path: './webview-out/markdown-preview.js', type: 'module' }]));
  const assets = {};
  const renderer = await addMermaidResources(current, assets);
  assert.deepEqual(renderer.scripts, [{ url: `${origin}/mermaid/webview-out/markdown-preview.js`, module: true }]);
  assert.deepEqual(Object.keys(assets).sort(), ['chunks/diagram.mjs', 'markdown-preview.js'].map(file => `${origin}/mermaid/webview-out/${file}`));
  const classic = await findMermaid(extension(['webview-out/markdown-preview.js']));
  assert.equal(classic.entries[0].module, false);
  const prepared = await prepareHtml({ html: '<pre><code class="language-mermaid">flowchart LR</code></pre>', styles: [], mermaid: current });
  assert.equal(prepared.diagrams, 1);
  assert.match(prepared.html, /class="language-mermaid mermaid"/);
  for (const invalid of ['../outside.js', '/webview-out/markdown-preview.js', 'https://example.invalid/evil.js', 'webview-out/missing.js']) {
    const result = await findMermaid(extension([invalid]));
    assert.ok(result.reason && !result.entries, invalid);
  }
  assert.match((await findMermaid(extension([]))).reason, /未声明/);
  assert.match((await findMermaid({ ...extension(['webview-out/markdown-preview.js']), id: 'other.mermaid' })).reason, /未提供/);
});
