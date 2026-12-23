const path = require('node:path');
const { readFile } = require('node:fs/promises');
const { parse } = require('jsonc-parser');
const { allowedFile } = require('./print-html.cjs');

const modes = {
  1: ['vscode-light', 'Light 2026', 'Light'],
  2: ['vscode-dark', 'Dark 2026', 'Dark'],
  3: ['vscode-high-contrast', 'Default High Contrast', 'HighContrast'],
  4: ['vscode-high-contrast-light', 'Default High Contrast Light', 'HighContrastLight']
};

async function themeColors(root, candidate, visited = new Set()) {
  const file = await allowedFile(root, candidate);
  if (!file || visited.has(file) || visited.size >= 16) return {};
  visited.add(file);
  const content = parse(await readFile(file, 'utf8'));
  const inherited = typeof content?.include === 'string'
    ? await themeColors(root, path.resolve(path.dirname(file), content.include), visited) : {};
  return { ...inherited, ...content?.colors };
}

async function previewTheme(vscode) {
  const [className, fallback, preference] = modes[vscode.window.activeColorTheme.kind] ?? modes[1];
  const workbench = vscode.workspace.getConfiguration('workbench');
  const allThemes = vscode.extensions.all.flatMap(extension => extension.extensionUri.scheme === 'file'
    && Array.isArray(extension.packageJSON.contributes?.themes)
    ? extension.packageJSON.contributes.themes.map(theme => ({ ...theme, root: extension.extensionPath })) : []);
  const matching = allThemes.filter(theme => ({ vs: 'vscode-light', 'vs-dark': 'vscode-dark', 'hc-black': 'vscode-high-contrast', 'hc-light': 'vscode-high-contrast-light' })[theme.uiTheme] === className);
  const colors = {};
  const defaults = matching.find(theme => theme.id === fallback);
  const selected = [workbench.get('colorTheme'), workbench.get(`preferred${preference}ColorTheme`), fallback]
    .map(name => name && matching.find(theme => theme.id === name || theme.label === name)).find(Boolean);
  for (const theme of new Set([defaults, selected])) {
    if (typeof theme?.path === 'string') {
      Object.assign(colors, await themeColors(theme.root, path.resolve(theme.root, theme.path)).catch(() => ({})));
    }
  }
  const overrides = workbench.get('colorCustomizations', {});
  Object.assign(colors, overrides);
  for (const [selector, value] of Object.entries(overrides)) {
    if ([...selector.matchAll(/\[([^\]]+)\]/g)].some(([, key]) => {
      const rx = key.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
      return [selected?.id, selected?.label].some(name => name && new RegExp(`^${rx}$`).test(name));
    })) Object.assign(colors, value);
  }
  const properties = Object.fromEntries(Object.entries(colors).filter(([key, value]) => /^[a-z][\w.-]*$/i.test(key)
    && typeof value === 'string' && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value))
    .map(([key, value]) => [`--vscode-${key.replaceAll('.', '-')}`, value]));

  // Use the host's bundled defaults when available, with a bundled CSS fallback.
  const source = await readFile(path.join(vscode.env.appRoot, 'out', 'vs', 'workbench', 'contrib', 'webview', 'browser', 'pre', 'index.html'), 'utf8').catch(() => '');
  const defaultsCss = /defaultStyles\.textContent\s*=\s*`([^`]+)`/.exec(source)?.[1];
  const css = defaultsCss?.includes('@layer vscode-default') && !/\$\{|<\/style/i.test(defaultsCss) ? defaultsCss : '';
  return { css, className, properties, id: selected?.id ?? selected?.label ?? '', label: selected?.label ?? selected?.id ?? '' };
}

module.exports = { previewTheme };
