const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows x64 VSIX on Windows x64.');
}

const project = path.join(__dirname, '..');
const source = path.join(project, 'native', 'bin', 'Release', 'net48');
const target = path.join(project, 'vendor', 'webview2');
execFileSync('dotnet', ['build', path.join(project, 'native', 'MarkdownPdf.csproj'), '-c', 'Release', '--nologo'], { cwd: project, stdio: 'inherit' });
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
for (const name of ['MarkdownPdf.exe', 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll', 'WebView2-LICENSE.txt', 'WebView2-NOTICE.txt']) {
  fs.copyFileSync(path.join(source, name), path.join(target, name));
}
fs.mkdirSync(path.join(project, 'dist'), { recursive: true });
