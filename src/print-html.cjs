const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { realpath, stat } = require('node:fs/promises');
const parseSrcset = require('parse-srcset');

const origin = 'https://markdown-print.invalid';
const imageTypes = new Map(Object.entries({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon'
}));
const assetTypes = new Map([...imageTypes, ...Object.entries({
  '.css': 'text/css; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf'
})]);
const omit = new Set(['base', 'meta', 'script', 'iframe', 'object', 'embed', 'canvas', 'video', 'audio', 'noscript']);
const escape = text => String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const local = file => path.isAbsolute(file) && !/^[\\/]{2}/.test(file);

function within(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function allowedPath(root, file) {
  if (!local(root) || !local(file) || !within(root, file)) return;
  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(file)]);
    if (!local(realFile) || !within(realRoot, realFile)) return;
    const info = await stat(realFile);
    return { file: realFile, info };
  } catch { /* Missing or inaccessible. */ }
}

async function allowedFile(root, file) {
  const target = await allowedPath(root, file);
  if (target?.info.isFile() && target.info.size <= 32 * 1024 * 1024) return target.file;
}

function documentFile(src, spec) {
  if (!src || /^(?:[\\/]{2}|\\)/.test(src)) return;
  try {
    if (/^file:/i.test(src)) return fileURLToPath(new URL(src));
    if (/^[a-z][a-z\d+.-]*:/i.test(src)) return;
    const name = decodeURIComponent(src.split(/[?#]/, 1)[0]);
    if (!name || /[:\\\0]/.test(name)) return;
    if (name.startsWith('/')) {
      return spec.workspacePath && path.resolve(spec.workspacePath, `.${name}`);
    }
    return spec.documentPath && path.resolve(path.dirname(spec.documentPath), name);
  } catch { /* Invalid file URI or encoding. */ }
}

function setAttr(node, name, value) {
  const old = node.attrs.find(attr => attr.name === name && !attr.namespace);
  if (old) old.value = value;
  else node.attrs.push({ name, value });
}

function cssFont(value) {
  return typeof value === 'string' && !/[;{}<>\\\r\n]/.test(value) ? value : '';
}

function hasLongCell(node) {
  if (node.tagName === 'td' || node.tagName === 'th') {
    const text = part => part.value ?? (part.childNodes ?? []).map(text).join('');
    return /\S{48}/u.test(text(node));
  }
  return (node.childNodes ?? []).some(hasLongCell);
}

async function prepareHtml(spec) {
  const { parseFragment, serialize, defaultTreeAdapter: tree } = await import('parse5');
  const body = parseFragment(spec.html);
  const images = new Map();
  let skipped = 0;
  let diagrams = 0;
  let omittedMedia = 0;
  let omittedImageVariants = 0;
  const root = spec.workspacePath || (spec.documentPath && path.dirname(spec.documentPath));

  async function imageUrl(src) {
    if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml|avif|bmp)[;,]/i.test(src ?? '')) return src;
    const candidate = documentFile(src, spec);
    const type = candidate && imageTypes.get(path.extname(candidate).toLowerCase());
    const file = type && root && await allowedFile(root, candidate);
    if (!file) return;
    const route = `/image/${images.size}`;
    images.set(route, { file, type });
    const fragment = src.includes('#') ? src.slice(src.indexOf('#')) : '';
    return new URL(`${origin}${route}${fragment}`).href;
  }

  async function visit(parent) {
    for (const node of [...parent.childNodes]) {
      if (!node.tagName) continue;
      const get = name => node.attrs.find(attr => attr.name === name && !attr.namespace)?.value;
      if (omit.has(node.tagName)) {
        if (['iframe', 'object', 'embed', 'canvas', 'video', 'audio'].includes(node.tagName)) omittedMedia++;
        tree.detachNode(node);
        continue;
      }
      node.attrs = node.attrs.filter(({ name }) => !name.startsWith('on') && !['ping', 'autofocus'].includes(name));
      if (node.tagName === 'link') {
        const url = get('rel')?.toLowerCase() === 'stylesheet' && await spec.linkStyle?.(get('href'));
        if (!url) tree.detachNode(node);
        else {
          node.attrs = node.attrs.filter(({ name }) => ['rel', 'href', 'media', 'title', 'disabled'].includes(name));
          setAttr(node, 'href', url);
        }
        continue;
      }
      if (spec.inlineStyle && get('style')) setAttr(node, 'style', await spec.inlineStyle(get('style'), true));
      if (node.tagName === 'style') {
        if (!spec.inlineStyle) tree.detachNode(node);
        else {
          const css = await spec.inlineStyle(node.childNodes.map(child => child.value ?? '').join(''), false);
          node.childNodes = [];
          tree.insertText(node, css.replace(/<\/style/ig, '<\\/style'));
        }
        continue;
      }
      if (node.tagName === 'a') {
        for (const attr of node.attrs.filter(item => item.name === 'href')) {
          const href = attr.value.trim();
          if (/^(?:#|https?:|mailto:)/i.test(href)) continue;
          const candidate = documentFile(href, spec);
          const target = root && candidate && await allowedPath(root, candidate);
          if (target) {
            const url = pathToFileURL(target.file);
            url.hash = href.includes('#') ? href.slice(href.indexOf('#')) : '';
            attr.value = url.href;
          } else {
            node.attrs = node.attrs.filter(item => item !== attr);
          }
        }
      }
      if (node.tagName === 'source' && parent.tagName !== 'picture') {
        tree.detachNode(node);
        continue;
      }
      if (node.tagName === 'img' || node.tagName === 'source') {
        const srcset = get('srcset');
        const variants = [];
        if (srcset) {
          const parsed = parseSrcset(srcset);
          if (!parsed.length) omittedImageVariants++;
          for (const candidate of parsed) {
            const url = await imageUrl(candidate.url);
            if (url) variants.push({ url, descriptor: candidate.w ? ` ${candidate.w}w` : candidate.d ? ` ${candidate.d}x` : '' });
            else omittedImageVariants++;
          }
        }
        if (variants.length) setAttr(node, 'srcset', variants.map(({ url, descriptor }) => url + descriptor).join(', '));
        else node.attrs = node.attrs.filter(attr => attr.name !== 'srcset');
        if (node.tagName === 'source') {
          node.attrs = node.attrs.filter(attr => attr.name !== 'src');
          if (!variants.length) tree.detachNode(node);
          continue;
        }
        const source = get('data-src') ?? get('src');
        const url = await imageUrl(source);
        if (!url && !variants.length && !(parent.tagName === 'picture' && parent.childNodes.some(child => child.tagName === 'source'))) {
          const placeholder = tree.createElement('span', 'http://www.w3.org/1999/xhtml', [{ name: 'class', value: 'pdf-missing-image' }]);
          tree.insertText(placeholder, `[图片未嵌入${get('alt') ? `：${get('alt')}` : ''}]`);
          tree.insertBefore(parent, placeholder, node);
          tree.detachNode(node);
          skipped++;
          continue;
        }
        node.attrs = node.attrs.filter(attr => attr.name !== 'src' && attr.name !== 'data-src');
        if (url) setAttr(node, 'src', url);
        else if (source) omittedImageVariants++;
        setAttr(node, 'loading', 'eager');
      }
      const classes = get('class')?.split(/\s+/) ?? [];
      if (classes.includes('mermaid')) diagrams++;
      else if (node.tagName === 'code' && parent.tagName === 'pre' && classes.includes('language-mermaid')) {
        diagrams++;
        if (spec.mermaid?.entries) setAttr(node, 'class', `${get('class')} mermaid`);
      }
      if (node.tagName === 'details') setAttr(node, 'open', '');
      if (node.tagName === 'table' && hasLongCell(node)) {
        setAttr(node, 'class', `${get('class') ?? ''} pdf-wide-table`.trim());
      }
      if (node.childNodes) await visit(node);
    }
  }
  await visit(body);

  const links = (spec.styleUrls ?? [])
    .map(url => `<link rel="stylesheet" href="${escape(url)}">`).join('\n');
  const fontSize = Number.isFinite(spec.fontSize) && spec.fontSize > 0 ? spec.fontSize : 14;
  const lineHeight = Number.isFinite(spec.lineHeight) && spec.lineHeight > 0 ? spec.lineHeight : 1.6;
  const page = spec.paper === 'Letter' ? [215.9, 279.4] : [210, 297];
  const pageHeight = page[spec.landscape ? 0 : 1];
  const settings = `--markdown-font-size:${fontSize}px;--markdown-line-height:${lineHeight};` +
    `--pdf-image-height:${pageHeight - 33}mm;` +
    (cssFont(spec.fontFamily) ? `--markdown-font-family:${spec.fontFamily};` : '') +
    (cssFont(spec.codeFont) ? `--vscode-editor-font-family:${spec.codeFont};` : '') +
    Object.entries(spec.theme?.properties ?? {}).map(([key, value]) => `${key}:${value};`).join('');

  const className = spec.theme?.className ?? 'vscode-light';
  const dark = className === 'vscode-dark' || className === 'vscode-high-contrast';
  const html = `<!doctype html><html${dark ? ' data-pdf-dark' : ''} style="${escape(settings)}"><head><meta charset="utf-8">` +
    `<title>${escape(spec.title)}</title>${spec.theme?.css ? `<style>${spec.theme.css}</style>` : ''}${links}` +
    `<link rel="stylesheet" href="${origin}/print.css"></head>` +
    `<body class="vscode-body ${escape(className)}${spec.wordWrap === false ? '' : ' wordWrap'}"` +
    ` data-vscode-theme-kind="${escape(className)}" data-vscode-theme-id="${escape(spec.theme?.id ?? '')}"` +
    ` data-vscode-theme-name="${escape(spec.theme?.label ?? '')}"><main class="markdown-body">${serialize(body)}</main></body></html>`;
  return { html, images, skipped, diagrams, omittedMedia, omittedImageVariants };
}

module.exports = { origin, prepareHtml, assetTypes, allowedFile, documentFile };
