const path = require('node:path');
const { readFile, writeFile } = require('node:fs/promises');
const postcss = require('postcss');
const values = require('postcss-value-parser');
const { origin, allowedFile, documentFile, assetTypes } = require('./print-html.cjs');

async function prepareStyles(spec, job, resources) {
  const resolved = new Map();
  const unavailable = new Set();
  const styleUrls = [];
  const documentRoot = spec.workspacePath || (spec.documentPath && path.dirname(spec.documentPath));

  async function asset(root, candidate, css) {
    if (!root || !candidate) return;
    const type = assetTypes.get(path.extname(candidate).toLowerCase());
    if (!type || css !== type.startsWith('text/css')) return;
    const file = await allowedFile(root, candidate);
    if (!file) return;
    const key = `${root}\0${file}`;
    if (resolved.has(key)) return resolved.get(key);
    if (resolved.size >= 512) return;
    const id = resolved.size;
    const url = `${origin}/style-asset/${id}`;
    resolved.set(key, url);
    if (!css) resources[url] = { file, type };
    else {
      try {
        const source = await readFile(file, 'utf8');
        if (source.length > 2 * 1024 * 1024) throw new RangeError('CSS too large');
        const copy = path.join(job, `style-${id}.css`);
        await writeFile(copy, await rewrite(source, root, candidate));
        resources[url] = { file: copy, type };
      } catch (error) {
        if (!(error.code || error instanceof RangeError || error.name === 'CssSyntaxError')) throw error;
        resolved.set(key, undefined);
        return;
      }
    }
    return url;
  }

  async function rewrite(source, root, file, inline = false) {
    const sheet = postcss.parse(inline ? `x{${source}}` : source);
    const jobs = [];
    function inspect(owner, property, imports) {
      const value = values(owner[property]);
      const missing = [];
      let found = false;
      const fontFallbacks = owner.prop?.toLowerCase() === 'src' && owner.parent?.name?.toLowerCase() === 'font-face';
      function record(token) {
        if (!token || !['string', 'word'].includes(token.type)) return;
        const reference = token.value.replace(/\\([\da-f]{1,6})\s?|\\([^\r\n])/gi,
          (_, hex, char) => char ?? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)));
        if (!imports && /^(?:#|data:image\/)/i.test(reference)) return;
        jobs.push(async () => {
          const candidate = documentFile(reference, { documentPath: file, workspacePath: root });
          const url = await asset(root, candidate, imports);
          const hash = !imports && url && reference.includes('#') ? new URL(reference, url).hash : '';
          if (url) found = true;
          else missing.push(`${file ?? ''}\0${reference}`);
          token.type = 'string'; token.quote = '"'; token.value = url ? url + hash : 'about:blank';
          owner[property] = value.toString();
        });
      }
      if (imports && value.nodes[0]?.type === 'string') record(value.nodes[0]);
      else value.walk(node => {
        if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return;
        record(node.nodes.find(item => item.type !== 'space' && item.type !== 'comment'));
        return false;
      });
      jobs.push(() => {
        if (!fontFallbacks || !found) for (const reference of missing) unavailable.add(reference);
      });
    }
    sheet.walkDecls(declaration => inspect(declaration, 'value', false));
    sheet.walkAtRules(/^import$/i, rule => inspect(rule, 'params', true));
    for (const resolve of jobs) await resolve();
    return inline ? sheet.toString().slice(2, -1) : sheet.toString();
  }

  for (const { relative, root, custom } of spec.styles) {
    const file = typeof relative === 'string' && root && (custom
      ? documentFile(relative, { workspacePath: root, documentPath: path.join(root, 'preview.md') })
      : path.resolve(root, relative));
    const url = await asset(root, file, true);
    if (url) styleUrls.push(url);
    else if (custom) unavailable.add(`style\0${relative}`);
    else throw new Error(`无法读取 VS Code 内置样式：${relative}`);
  }

  return {
    styleUrls, unavailable,
    linkStyle: async href => {
      const file = documentFile(href, { documentPath: spec.documentPath, workspacePath: documentRoot });
      const url = await asset(documentRoot, file, true);
      if (!url) unavailable.add(`link\0${href}`);
      return url;
    },
    inlineStyle: async (source, inline) => {
      try { return await rewrite(source, documentRoot, spec.documentPath, inline); }
      catch (error) {
        if (error.name !== 'CssSyntaxError') throw error;
        // Browsers still use the valid declarations in partially invalid CSS.
        // Keep those declarations; the print origin still blocks unlisted URLs.
        unavailable.add('inline\0parse');
        return source;
      }
    }
  };
}

module.exports = { prepareStyles };
