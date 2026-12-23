const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { mkdtemp, mkdir, readFile, writeFile, rm } = require('node:fs/promises');
const { prepareHtml, allowedFile } = require('../src/print-html.cjs');
const { prepareStyles } = require('../src/style-assets.cjs');

test('preserves fixed content and limits resource access to the project', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mdpdf-html-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'root');
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await mkdir(path.join(root, 'assets'));
  await writeFile(path.join(root, '图 片.svg'), '<svg/>');
  await writeFile(path.join(root, 'tool.py'), 'print("fixture")');
  await writeFile(path.join(root, 'page.html'), '<h1 id="part">fixture</h1>');
  await writeFile(path.join(dir, 'outside.svg'), '<svg/>');
  const spec = {
    title: 'A & B', styles: [], workspacePath: root, documentPath: path.join(root, 'docs', 'report.md'),
    html: '<h1 id="section">标题</h1><pre><code>  alpha\n    beta</code></pre>' +
      '<img data-src="/图%20片.svg" src="ignored" srcset="https://example.invalid/x 2x">' +
      '<img src="../图%20片.svg"><img src="../../outside.svg" alt="outside"><img src="//server/a.svg" alt="remote">' +
      '<a href="#section">anchor</a><a href="../tool.py">python</a><a href="../page.html#part">html</a>' +
      '<a href="../assets/">directory</a><a href="../missing.bin">missing</a><a href="javascript:noop()">plain</a>' +
      '<script>NO_SCRIPT</script><meta http-equiv="refresh" content="0"><div onclick="noop()">SAFE</div>'
  };
  const result = await prepareHtml(spec);
  assert.equal(result.images.size, 2);
  assert.equal(result.skipped, 2);
  assert.equal(result.omittedImageVariants, 1);
  assert.match(result.html, /<title>A &amp; B<\/title>/);
  assert.match(result.html, /<h1 id="section">标题<\/h1>/);
  assert.match(result.html, /<pre><code>  alpha\n    beta<\/code><\/pre>/);
  assert.match(result.html, /href="#section"/);
  assert.match(result.html, new RegExp(`href="${pathToFileURL(path.join(root, 'tool.py')).href}"`));
  assert.match(result.html, new RegExp(`href="${pathToFileURL(path.join(root, 'page.html')).href}#part"`));
  assert.match(result.html, new RegExp(`href="${pathToFileURL(path.join(root, 'assets')).href}"`));
  assert.match(result.html, /图片未嵌入：outside/);
  assert.doesNotMatch(result.html, /srcset|NO_SCRIPT|onclick|http-equiv|missing\.bin|href="javascript:/);
  assert.equal(await allowedFile(root, path.join(root, '..', 'outside.svg')), undefined);
  assert.equal(await allowedFile(root, path.join(root, '图 片.svg')), path.join(root, '图 片.svg'));
  const picture = await prepareHtml({ ...spec,
    html: '<picture><source srcset="../图%20片.svg 1x, https://example.invalid/image.svg 2x"><img src="../图%20片.svg" width="120" height="29"></picture>' });
  assert.match(picture.html, /<source srcset="https:\/\/markdown-print\.invalid\/image\/0 1x">/);
  assert.match(picture.html, /width="120" height="29"/);
  assert.doesNotMatch(picture.html, /example\.invalid/);
});

test('only maps local in-root CSS imports, backgrounds and usable font variants', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mdpdf-css-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'root');
  await mkdir(root);
  await writeFile(path.join(root, 'base.css'), '@import "tokens.css"; .print{background:url("图 片.svg")}');
  await writeFile(path.join(root, 'tokens.css'), '.print{color:#123456} @font-face{font-family:demo;src:url(local.woff2),url(missing.ttf)}');
  await writeFile(path.join(root, '图 片.svg'), '<svg/>');
  await writeFile(path.join(root, 'local.woff2'), 'fixture');
  await writeFile(path.join(dir, 'outside.svg'), '<svg id="outside"/>');
  const resources = {};
  const prepared = await prepareStyles({ styles: [{ relative: 'base.css', root }], documentPath: path.join(root, 'sample.md') }, dir, resources);
  assert.equal(prepared.unavailable.size, 0);
  const css = await readFile(resources[prepared.styleUrls[0]].file, 'utf8');
  assert.match(css, /@import "https:\/\/markdown-print\.invalid\/style-asset\//);
  assert.equal(Object.values(resources).filter(asset => asset.type === 'font/woff2').length, 1);
  assert.equal(Object.values(resources).filter(asset => asset.type === 'image/svg+xml').length, 1);
  const unsafe = await prepared.inlineStyle('background:url(../outside.svg);cursor:url(https://example.invalid/a.png),auto', true);
  assert.equal(prepared.unavailable.size, 2);
  assert.match(unsafe, /about:blank/);
  assert.doesNotMatch(unsafe, /outside\.svg|example\.invalid/);
  assert.equal(Object.keys(resources).length, 4);
});
