/**
 * 设置仓库的 description 与 topics（1024Store / 市场都靠 topics 发现插件）。
 *
 * token 从 ~/.dsh/github-token 读取（仓库外，不会被提交）；需要 Administration 写权限。
 *
 * 用法：
 *   node scripts/github-setup.mjs --check   # 只读，确认 token 权限与当前值
 *   node scripts/github-setup.mjs           # 写入 description + topics
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OWNER = 'quoteP';
const REPO = 'dsh-ai-work-pip';
const tokenFile = path.join(os.homedir(), '.dsh', 'github-token');

const token = fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '';
if (token.length === 0) {
  console.log('token 文件为空：' + tokenFile);
  console.log('把 GitHub token 粘进这个文件（只放 token 一行，别加引号），然后重跑。');
  process.exit(1);
}

const description = '把 AI 工作过程放进画中画小窗，随时盯着 Agent 在浏览器里的每一步。';
const topics = [
  'dsh-plugin',
  'deepseek-harness',
  'cordis-plugin',
  'dsh',
  'picture-in-picture',
  'visualization',
  'monitoring',
  'browser-automation',
  'productivity',
];

const headers = {
  authorization: 'Bearer ' + token,
  accept: 'application/vnd.github+json',
  'user-agent': 'dsh-ai-work-pip',
  'content-type': 'application/json',
};

const check = process.argv.includes('--check');
const url = `https://api.github.com/repos/${OWNER}/${REPO}`;

if (check) {
  const response = await fetch(url, { headers });
  console.log('读取仓库:', response.status);
  if (!response.ok) {
    console.log((await response.text()).slice(0, 200));
    process.exit(1);
  }
  const json = await response.json();
  console.log('description:', json.description);
  console.log('topics:', JSON.stringify(json.topics ?? []));
  process.exit(0);
}

// GitHub keeps topics on their own endpoint; PATCH ignores the field silently.
const topicsResponse = await fetch(url + '/topics', {
  method: 'PUT',
  headers,
  body: JSON.stringify({ names: topics }),
});
console.log('topics 状态:', topicsResponse.status);
if (!topicsResponse.ok) console.log((await topicsResponse.text()).slice(0, 200));

const response = await fetch(url, {
  method: 'PATCH',
  headers,
  body: JSON.stringify({ description, topics, has_issues: true }),
});
console.log('写入状态:', response.status);
if (response.ok) {
  const json = await response.json();
  console.log('description:', json.description);
  console.log('topics:', JSON.stringify(json.topics));
} else {
  console.log('失败：', (await response.text()).slice(0, 300));
  console.log('如果还是 403，说明 token 缺 "Administration: Read and write"（或 classic 的 repo scope）。');
  process.exit(1);
}
