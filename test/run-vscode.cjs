const path = require('node:path');
const { rm, mkdir, writeFile, readdir, readFile } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { createServer } = require('node:net');
const { runTests } = require('@vscode/test-electron');
const manifest = require('../package.json');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'test-output');

async function main() {
  const installed = process.env.VSCODE_EXECUTABLE_PATH || path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  const vsix = process.argv[2] && path.resolve(process.argv[2]);
  await mkdir(output, { recursive: true });
  const profile = path.join(output, 'profile');
  const extensions = path.join(output, 'extensions');
  const workspace = path.join(output, 'workspace');
  await Promise.all([profile, extensions, workspace].map(dir => rm(dir, { recursive: true, force: true })));
  const generated = ['expectations.json', '长行回归.pdf', '长行回归-Letter横向.pdf', '图片异常.pdf', '公开样例指南.pdf', '双图表回归.pdf', 'Mermaid异常.pdf', 'Mermaid入口迁移.pdf'];
  generated.push('原生预览样式.json', '花式格式验收.pdf', '花式格式验收-重复.pdf', '花式格式验收-深色.pdf', '资源安全边界.pdf', '越界图片.svg');
  await Promise.all(generated.map(name => rm(path.join(output, name), { force: true })));
  await mkdir(workspace, { recursive: true });
  await mkdir(path.join(profile, 'User'), { recursive: true });
  await writeFile(path.join(profile, 'User', 'settings.json'), JSON.stringify({
    'workbench.startupEditor': 'none', 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
    'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'workbench.colorTheme': 'Light 2026'
  }));
  const isolated = ['--user-data-dir', profile, '--extensions-dir', extensions];
  let actual = root;
  if (vsix) {
    let cli = path.join(path.dirname(installed), 'resources', 'app', 'out', 'cli.js');
    if (!existsSync(cli)) {
      // Some Windows builds keep the CLI under a versioned directory.
      const bin = path.join(path.dirname(installed), 'bin');
      const wrapper = await readFile(path.join(bin, 'code.cmd'), 'utf8');
      const relativeCli = /"%~dp0([^"\r\n]*[\\/]cli\.js)"/i.exec(wrapper)?.[1];
      if (!relativeCli) throw new Error('Cannot locate VS Code CLI from bin/code.cmd');
      cli = path.resolve(bin, relativeCli);
    }
    const result = spawnSync(installed, [cli, ...isolated, '--install-extension', vsix], {
      stdio: 'inherit', timeout: 60_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    });
    if (result.status !== 0) throw result.error ?? new Error(`VSIX install exited ${result.status}`);
    const prefix = `${manifest.publisher}.${manifest.name}-${manifest.version}`.toLowerCase();
    const unpacked = (await readdir(extensions)).find(name => name.toLowerCase() === prefix || name.toLowerCase().startsWith(`${prefix}-`));
    if (!unpacked) throw new Error('VSIX was not installed into the isolated extensions directory');
    actual = path.join(extensions, unpacked);
  }
  const port = await new Promise((resolve, reject) => {
    const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
  await runTests({
    vscodeExecutablePath: installed, extensionDevelopmentPath: actual,
    extensionTestsPath: path.join(__dirname, 'vscode-suite.cjs'),
    launchArgs: [...isolated, '--skip-welcome', '--disable-workspace-trust', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, workspace],
    extensionTestsEnv: { MDPDF_TEST_PROJECT: root, MDPDF_EXPECTED_EXTENSION: actual, MDPDF_PREVIEW_CDP: `http://127.0.0.1:${port}` }
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
