#!/usr/bin/env node
/* 用 GitHub REST API 把当前 commit 的文件树推上去。
   为什么不用 git push：这台机器的代理只放行 api.github.com，github.com:443 的
   CONNECT 隧道会被 502 掉；而 SSH 22 虽然通，账户又没加公钥（token 缺 admin:public_key）。
   API 走 api.github.com，能稳定完成同样的事。 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const OWNER = 'forscienceshw';
const REPO = 'flash-sprint';
const BRANCH = 'main';
const TOKEN = execSync('gh auth token', { encoding: 'utf8' }).trim();
const API = 'https://api.github.com';

const SKIP = [/^\.workbuddy\//, /^node_modules\//, /^generated\//, /^_scratch\//];

async function api(method, p, body) {
  const res = await fetch(API + p, {
    method,
    headers: {
      Authorization: 'Bearer ' + TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'flash-sprint-release'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`${method} ${p} -> ${res.status} ${(data && data.message) || text.slice(0, 200)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

async function main() {
  // -z：中文文件名不会被转义成 \345\204\277 这种八进制
  const list = execSync('git ls-files -z', { cwd: ROOT, encoding: 'utf8' })
    .split('\0').map(s => s.trim()).filter(Boolean).filter(f => !SKIP.some(re => re.test(f)));
  console.log('待推送文件 ' + list.length + ' 个');

  const blobs = await pool(list, 4, async (f, i) => {
    const buf = fs.readFileSync(path.join(ROOT, f));
    const r = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, {
      content: buf.toString('base64'),
      encoding: 'base64'
    });
    if ((i + 1) % 8 === 0 || i === list.length - 1) console.log('  blob ' + (i + 1) + '/' + list.length);
    return { path: f.replace(/\\/g, '/'), mode: '100644', type: 'blob', sha: r.sha };
  });

  const tree = await api('POST', `/repos/${OWNER}/${REPO}/git/trees`, { tree: blobs });

  let parents = [];
  try {
    const ref = await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`);
    parents = [ref.object.sha];
  } catch (e) {
    if (e.status !== 404) throw e;
  }

  const msg = (process.env.COMMIT_MSG || '同步代码').replace(/\n/g, ' ');
  const commit = await api('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    message: msg,
    tree: tree.sha,
    parents
  });
  console.log('commit ' + commit.sha.slice(0, 8) + '  ' + msg);

  if (parents.length) {
    await api('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
  } else {
    await api('POST', `/repos/${OWNER}/${REPO}/git/refs`, { ref: 'refs/heads/' + BRANCH, sha: commit.sha });
  }
  console.log('已更新 refs/heads/' + BRANCH);
}

main().catch(e => {
  console.error('✗ ' + e.message);
  process.exit(1);
});
