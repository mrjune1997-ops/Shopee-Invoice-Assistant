const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// 可选环境变量：
//   PLAYWRIGHT_CLI    Playwright CLI 入口（playwright-core/lib/tools/cli-client/cli.js）
//   CHROMIUM_PATH     自定义 Chromium/Chrome 可执行文件路径（默认使用 Playwright 自带的 Chromium）
let cli;
try {
  cli = process.env.PLAYWRIGHT_CLI || require.resolve('playwright-core/lib/tools/cli-client/cli.js');
} catch {
  console.error('未找到 playwright-core。请先安装，或用 PLAYWRIGHT_CLI 指定 cli.js 的完整路径。');
  process.exit(1);
}
const out = path.resolve('output/playwright');
const extension = path.resolve(process.argv[2] || 'extension');
if (!fs.existsSync(path.join(extension, 'manifest.json'))) throw Error('Missing extension');
fs.mkdirSync(out, {recursive:true});
const profile = fs.mkdtempSync(path.join(out, 'isolated-'));
const downloads = path.join(out, 'downloads');
fs.mkdirSync(downloads, { recursive: true });
fs.mkdirSync(path.join(profile,'Default'));
fs.writeFileSync(path.join(profile,'Default','Preferences'), JSON.stringify({download:{default_directory: downloads, prompt_for_download:false, directory_upgrade:true}}));
const config = require('./browser.config.json');
config.browser.launchOptions.args = ['--disable-extensions-except='+extension, '--load-extension='+extension];
if (process.env.CHROMIUM_PATH) config.browser.launchOptions.executablePath = process.env.CHROMIUM_PATH;
const configFile = path.join(out, 'launch.json');
fs.writeFileSync(configFile, JSON.stringify(config));
function run(...args) {
  const result = spawnSync(process.execPath, [cli, '-s=sie-'+process.pid, ...args], { encoding: 'utf8', timeout: 120000, windowsHide: true });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.status !== 0 || result.stdout?.includes('### Error')) throw Error('Browser check failed: '+args.join(' '));
}
try {
  run('open','--config='+configFile, '--persistent','--profile='+profile);
  for (const test of process.argv.length>3 ? ['setup',...process.argv.slice(3)] : ['setup','verify','startup','no-shop-id','verify','regions','multi-shop','setup','native']) run('run-code','--filename','tests/browser-'+test+'.js');
} finally { run('close'); }
