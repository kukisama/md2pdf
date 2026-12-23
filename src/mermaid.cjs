const path = require('node:path');
const { realpath, readdir, stat } = require('node:fs/promises');
const { randomBytes } = require('node:crypto');
const { origin } = require('./print-html.cjs');

const mermaidId = 'vscode.mermaid-markdown-features';
const scriptFile = /^[\w.-]+\.(?:js|mjs)$/i;
const safeSegment = /^[\w.-]+$/;
const isLocal = value => typeof value === 'string' && path.isAbsolute(value) && !/^[\\/]{2}/.test(value);
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

async function findMermaid(extension) {
  if (extension?.id !== mermaidId || extension.extensionUri?.scheme !== 'file' || !isLocal(extension.extensionPath)) {
    return { reason: '当前 VS Code 扩展宿主未提供官方内置 Mermaid 组件' };
  }
  const declaration = extension.packageJSON?.contributes?.['markdown.previewScripts'];
  const declared = Array.isArray(declaration) ? declaration.map(value => typeof value === 'string' ? value : value?.path).filter(value => typeof value === 'string') : [];
  const entries = [];
  if (!declared.length) return { declared, reason: '官方内置 Mermaid 组件未声明 Markdown 预览脚本' };

  const root = await realpath(extension.extensionPath).catch(() => undefined);
  if (!isLocal(root)) return { declared, reason: '无法访问官方内置 Mermaid 组件目录' };
  for (const contribution of declaration) {
    const relative = typeof contribution === 'string' ? contribution : contribution?.path;
    if (typeof relative !== 'string') continue;
    const segments = relative.replaceAll('\\', '/').replace(/^\.\//, '').split('/');
    if (!segments.every(piece => safeSegment.test(piece) && piece !== '.' && piece !== '..') || !scriptFile.test(segments.at(-1))) continue;
    const candidate = path.join(root, ...segments);
    const entry = await realpath(candidate).catch(() => undefined);
    if (!isLocal(entry) || !inside(root, entry) || !inside(path.dirname(candidate), entry)) continue;
    if (!(await stat(entry).catch(() => undefined))?.isFile()) continue;
    entries.push({ segments, module: contribution?.type === 'module' });
  }
  if (entries.length !== declaration.length) return { declared, reason: '官方内置 Mermaid 的清单入口格式不受支持或脚本文件不可读取' };
  return { root, entries, declared };
}

async function addMermaidResources(renderer, resources) {
  if (!renderer?.entries) return;
  const assets = Object.create(null);
  const uri = segments => `${origin}/mermaid/${segments.map(encodeURIComponent).join('/')}`;
  const folders = new Set(renderer.entries.map(({ segments }) => segments.slice(0, -1).join('/')));
  async function collect(directory) {
    for (const file of await readdir(path.join(renderer.root, ...directory), { withFileTypes: true })) {
      if (!safeSegment.test(file.name)) continue;
      const segments = [...directory, file.name];
      if (file.isDirectory()) await collect(segments);
      else if (file.isFile() && scriptFile.test(file.name)) {
        assets[uri(segments)] = { file: path.join(renderer.root, ...segments), type: 'text/javascript; charset=utf-8' };
      }
    }
  }
  try {
    for (const folder of folders) await collect(folder ? folder.split('/') : []);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) return;
    throw error;
  }
  const scripts = renderer.entries.map(({ segments, module }) => ({ url: uri(segments), module }));
  if (!scripts.every(({ url }) => assets[url])) return;
  Object.assign(resources, assets);
  return { scripts, nonce: randomBytes(18).toString('base64') };
}

module.exports = { mermaidId, findMermaid, addMermaidResources };
