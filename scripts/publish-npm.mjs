/**
 * npm 发布：把当前 package.json 版本发到 npmjs。
 *
 * 前置：
 *   1. 在 https://www.npmjs.com/settings/<user>/tokens 建 token
 *      （Classic → Automation，或 Granular → 勾选 bypass 2FA、Read+Write、限定 dsh-ai-work-pip）
 *   2. 提供 NPM_TOKEN 环境变量（不给就跑 dry-run，只做检查）
 *
 * 用法：
 *   NPM_TOKEN=npm_xxx node scripts/publish-npm.mjs
 *   node scripts/publish-npm.mjs            # 只校验，不发布
 *
 * 设计：token 写进临时 .npmrc（项目内），发布后立即删除，不上全局配置、不进命令行参数。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const token = process.env.NPM_TOKEN;
const publish = typeof token === 'string' && token.length > 0;

// Windows resolves npm through npm.cmd; execFileSync does not consult PATHEXT.
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
// Node refuses to spawn .cmd without a shell on Windows (EINVAL).
const npmSpawn = { shell: process.platform === 'win32' };

const problems = [];
const notes = [];

// 1. 版本与 CHANGELOG 必须对得上
const changelog = fs.readFileSync(path.join(root, 'docs/CHANGELOG.md'), 'utf8');
if (!changelog.includes('## [' + pkg.version + ']')) {
  problems.push('docs/CHANGELOG.md 里没有 ' + pkg.version + ' 的条目');
} else {
  notes.push('CHANGELOG 有 ' + pkg.version);
}

// 2. 工作区必须干净（允许未跟踪的忽略文件）
try {
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', ...npmSpawn }).trim();
  if (status.length > 0) problems.push('工作区不干净：\n' + status);
  else notes.push('工作区干净');
} catch {
  problems.push('不是 git 仓库，无法确认提交状态');
}

// 3. 与 npm 上已发布版本比较
try {
  const published = execFileSync(npmBin, ['view', pkg.name, 'version'], { cwd: root, encoding: 'utf8', ...npmSpawn }).trim();
  notes.push('npm latest = ' + (published.length > 0 ? published : '(空)'));
  if (published === pkg.version) problems.push('npm 已有 ' + pkg.version + '，需要先升版本');
} catch {
  notes.push('npm 上查不到版本（首次发布或网络问题）');
}

// 4. 打包内容
const pack = execFileSync(npmBin, ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', ...npmSpawn });
const packInfo = JSON.parse(pack)[0];
notes.push('包体积 ' + (packInfo.size / 1024 / 1024).toFixed(2) + ' MB，文件数 ' + packInfo.entryCount);
if (packInfo.files.some((f) => f.path.endsWith('.tgz'))) problems.push('打包内容里混进了 .tgz');

console.log('=== 发布前检查 ===');
for (const note of notes) console.log('  ok   ' + note);
for (const problem of problems) console.log('  FAIL ' + problem);

if (problems.length > 0) {
  console.log('\n有问题，停止。');
  process.exit(1);
}

if (!publish) {
  console.log('\n没有 NPM_TOKEN：只做了检查，没有发布。');
  console.log('设置后重跑：NPM_TOKEN=npm_xxx node scripts/publish-npm.mjs');
  process.exit(0);
}

// token 走临时 userconfig：不在 argv 里，也不改全局 ~/.npmrc
const npmrc = path.join(root, '.npmrc.publish');
let failure = null;
fs.writeFileSync(npmrc, '//registry.npmjs.org/:_authToken=' + token + '\n', { mode: 0o600 });
try {
  console.log('\n=== npm publish ===');
  // The config path lives in an env var: on Windows the project path contains
  // a space, and a shell-spawned argument would be split at it.
  const out = execFileSync(npmBin, ['publish', '--access', 'public'], {
    cwd: root,
    encoding: 'utf8',
    ...npmSpawn,
    env: { ...process.env, npm_config_userconfig: npmrc },
  });
  console.log(out.trim());
} catch (error) {
  // Remember the failure and still run the cleanup below: exiting here would
  // skip the finally block and leave the token file on disk.
  failure = String(error?.stdout ?? '') + String(error?.stderr ?? error);
} finally {
  try {
    fs.rmSync(npmrc, { force: true });
  } catch {}
}

if (failure !== null) {
  console.log('publish 失败：\n' + failure);
  process.exit(1);
}

const mine = execFileSync('npm', ['view', pkg.name + '@' + pkg.version, 'version'], { cwd: root, encoding: 'utf8', ...npmSpawn }).trim();
console.log('\n已发布：' + mine);
