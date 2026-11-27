'use strict';
/* 检查更新：直接问 GitHub Releases API（api.github.com），不走 electron-updater。
   为什么不用 electron-updater：它的公共仓库模式会去 github.com/…/releases/download/…
   取 latest.yml，而 github.com 在不少网络（含本机实测）是被拦的；
   api.github.com 反而通。所以这里自己列 release、自己下资产、自己校验 sha256。

   手动检查 = 用户点按钮；自动检查 = 启动后延迟一次 + 每 6 小时一次（设置里可关）。 */
const { app, shell, net } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const store = require('./store');

const REPO = 'forscienceshw/flash-sprint';
const API = 'https://api.github.com/repos/' + REPO;
const UA = 'flash-sprint-updater';

let state = { status: 'idle', percent: 0, version: '', notes: '', error: '', file: '', at: 0 };
let timer = null;
let winGetter = () => null;
let downloading = false;

function push(patch) {
  state = Object.assign({}, state, patch, { at: Date.now() });
  const w = winGetter();
  if (w && !w.isDestroyed()) w.webContents.send('update:status', state);
  return state;
}

function snapshot() { return Object.assign({ current: app.getVersion(), packaged: app.isPackaged }, state); }

/* ---------- 网络：用 Electron 的 net，会走系统代理（Node 的 https 不走） ---------- */
/* 关闭缓存：发布时资产被 --clobber 换过，id 会变；`/releases/latest` 一旦命中本地缓存
   就会拿着旧资产 id 去下载，得到一个莫名其妙的 404。 */
function noCache(url) {
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now();
}

function apiGet(url, headers) {
  return new Promise((resolve, reject) => {
    let r;
    try {
      r = net.request({ method: 'GET', url: noCache(url), redirect: 'follow' });
    } catch (e) { return reject(e); }
    r.setHeader('User-Agent', UA);
    r.setHeader('Cache-Control', 'no-cache, no-store');
    r.setHeader('Pragma', 'no-cache');
    r.setHeader('Accept', headers && headers.accept ? headers.accept : 'application/vnd.github+json');
    const chunks = [];
    let size = 0;
    const timerOut = setTimeout(() => { try { r.abort(); } catch (e) {} reject(new Error('请求超时（20 秒）')); }, 20000);
    r.on('response', res => {
      res.on('data', c => { chunks.push(c); size += c.length; if (size > 4 * 1024 * 1024) { try { r.abort(); } catch (e) {} } });
      res.on('end', () => {
        clearTimeout(timerOut);
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) {
          const err = new Error('HTTP ' + res.statusCode + (res.statusCode === 404 ? '（仓库或 Release 不存在）' : ''));
          err.statusCode = res.statusCode;
          err.body = body.slice(0, 300);
          return reject(err);
        }
        resolve({ status: res.statusCode, headers: res.headers, body });
      });
      res.on('error', e => { clearTimeout(timerOut); reject(e); });
    });
    r.on('error', e => { clearTimeout(timerOut); reject(e); });
    r.end();
  });
}

function apiJson(url) {
  return apiGet(url).then(r => JSON.parse(r.body));
}

/* 流式下载 + 边下边算 sha256；支持 302 到 objects.githubusercontent.com */
function downloadAsset(assetId, dest, onProgress) {
  const url = API + '/releases/assets/' + assetId;
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = dest + '.part';
    const out = fs.createWriteStream(tmp);
    const hash = crypto.createHash('sha256');
    let got = 0;
    let total = 0;
    let done = false;
    const fail = e => {
      if (done) return; done = true;
      try { out.destroy(); } catch (_) {}
      try { fs.unlinkSync(tmp); } catch (_) {}
      reject(e);
    };
    let r;
    try {
      r = net.request({ method: 'GET', url: noCache(url), redirect: 'follow' });
    } catch (e) { return fail(e); }
    r.setHeader('User-Agent', UA);
    r.setHeader('Cache-Control', 'no-cache, no-store');
    r.setHeader('Accept', 'application/octet-stream');
    /* 超时按「多久没收到数据」算，不设总时长：GitHub 的资产域名直连时只有两百 KB/s，
       84 MB 要下好几分钟，一刀切 3 分钟会把正常下载砍掉；卡住不动才算失败。 */
    let idle = null;
    const armIdle = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        try { r.abort(); } catch (e) {}
        fail(new Error('下载卡住了（60 秒没有收到数据），重试一次'));
      }, 60000);
    };
    armIdle();
    const done_ = () => clearTimeout(idle);
    r.on('response', res => {
      if (res.statusCode >= 400) { done_(); return fail(new Error('HTTP ' + res.statusCode)); }
      const cl = res.headers['content-length'];
      total = Array.isArray(cl) ? (+cl[0] || 0) : (+cl || 0);
      res.on('data', c => {
        got += c.length; hash.update(c); out.write(c); armIdle();
        if (onProgress) onProgress(got, total);
      });
      res.on('end', () => {
        done_();
        out.end(() => {
          if (done) return;
          done = true;
          try {
            fs.renameSync(tmp, dest);
            resolve({ file: dest, size: got, sha256: hash.digest('hex') });
          } catch (e) { fail(e); }
        });
      });
      res.on('error', e => { done_(); fail(e); });
    });
    r.on('error', e => { done_(); fail(e); });
    r.end();
  });
}

/* ---------- 版本比较：1.2.10 > 1.2.9；带 v 前缀、带 -beta 都能比 ---------- */
function cmp(a, b) {
  const parse = v => String(v || '').replace(/^v/i, '').split(/[-+]/)[0].split('.').map(n => parseInt(n, 10) || 0);
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function isPre(v) { return /-/.test(String(v || '').replace(/^v/i, '')); }

function friendly(e) {
  const m = String((e && e.message) || e || '');
  if (/404/.test(m)) return '仓库里还没有发布过 Release';
  if (/403|rate limit|API rate/i.test(m)) return 'GitHub 接口被限流了，过一小时再试（或先手动到 Release 页下载）';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::|超时/.test(m)) return '连不上 GitHub，检查网络后重试';
  if (/sha256|校验/.test(m)) return '安装包校验失败，可能下载不完整，重试一次';
  return m.slice(0, 300);
}

function pickAsset(rel, wantVer) {
  const assets = rel.assets || [];
  const exeName = 'FlashSprint-Setup-' + wantVer + '.exe';
  return assets.find(a => a.name === exeName)
    || assets.find(a => /^FlashSprint-Setup-.*\.exe$/i.test(a.name))
    || null;
}

/* 取目标 release：稳定通道用 /latest（GitHub 本来就排除预发布），Beta 通道自己列 */
async function findRelease(channel) {
  if (channel === 'beta') {
    const list = await apiJson(API + '/releases?per_page=20');
    const rel = (Array.isArray(list) ? list : []).filter(r => !r.draft);
    if (!rel.length) throw new Error('404');
    return rel[0];                                    // API 按创建时间倒序
  }
  return apiJson(API + '/releases/latest');
}

async function check(opts) {
  const manual = !!(opts && opts.manual);
  const force = !!(opts && opts.force);        // 自检用：开发模式下也真的去问一次
  if (!app.isPackaged && !force) {
    return push({ status: 'dev', error: '', message: '开发模式不检查更新（打包安装后才会生效）' });
  }
  const cfg = store.load().update || {};
  const cur = app.getVersion();
  try {
    push({ status: 'checking', error: '', message: manual ? '正在检查…' : '' });
    const rel = await findRelease(cfg.channel || 'stable');
    const ver = String(rel.tag_name || '').replace(/^v/i, '');
    if (!ver) throw new Error('Release 里读不到版本号');

    if (cmp(ver, cur) <= 0 && !(isPre(ver) && ver !== cur)) {
      return push({ status: 'none', version: cur, error: '', message: '' });
    }
    if (!manual && cfg.skipped && cmp(ver, cfg.skipped) <= 0) {
      return push({ status: 'skipped', version: ver });
    }
    const asset = pickAsset(rel, ver);
    if (!asset) return push({ status: 'error', error: 'v' + ver + ' 的 Release 里没有安装包' });
    return push({
      status: 'available', version: ver, error: '', message: '', assetId: asset.id, assetSize: asset.size,
      assetSha256: String(asset.digest || '').replace(/^sha256:/i, ''),   // GitHub 2023 起给每个资产算 sha256
      notes: String(rel.body || '').replace(/\r/g, '').slice(0, 2000),
      pageUrl: rel.html_url || ''
    });
  } catch (e) {
    return push({ status: 'error', error: friendly(e) });
  }
}

async function download() {
  if (downloading) return snapshot();
  if (!state.assetId) {
    push({ status: 'error', error: '还没有可下载的版本，先点「检查更新」' });
    return snapshot();
  }
  downloading = true;
  const dir = path.join(app.getPath('userData'), 'updates');
  const dest = path.join(dir, 'FlashSprint-Setup-' + state.version + '.exe');
  try {
    push({ status: 'downloading', percent: 0, error: '' });
    let last = 0;
    const r = await downloadAsset(state.assetId, dest, (got, total) => {
      const pct = total ? Math.round(got / total * 100) : 0;
      if (pct !== last) { last = pct; push({ status: 'downloading', percent: pct }); }
    });
    const want = state.assetSha256 || '';
    if (want && want.toLowerCase() !== r.sha256.toLowerCase()) {
      try { fs.unlinkSync(r.file); } catch (e) {}
      throw new Error('sha256 校验失败');
    }
    downloading = false;
    return push({ status: 'downloaded', percent: 100, file: r.file, size: r.size, sha256: r.sha256 });
  } catch (e) {
    downloading = false;
    return push({ status: 'error', error: friendly(e) });
  }
}

/* 启动安装程序。
 *
 * 踩过的坑：早先这里写的是
 *     spawn(file, [], { detached: true, stdio: 'ignore', windowsHide: true })
 * 结果用户点了「打开安装向导」，软件退出了，安装程序却再也没出现。
 * 原因不是没启动成功 —— 进程确实起来了 —— 而是 libuv 在 windowsHide 时会给子进程的
 * STARTUPINFO 塞 STARTF_USESHOWWINDOW + SW_HIDE，NSIS 的向导是照这个 nCmdShow 建主窗口的，
 * 于是整个安装界面被自己藏了起来（实测：同样的调用，windowsHide 时窗口列表里查不到它，
 * 去掉就正常出现）。
 *
 * 所以现在：优先让系统 shell 去开（等价于双击，UAC 提权和窗口状态都交给 Windows），
 * 失败了再退回 spawn，但绝不带 windowsHide，并且挂上 error 监听 —— 不然 spawn 失败只是
 * 抛一个没人接的 'error' 事件，界面上什么也看不到。
 *
 * --updated 是 electron-builder 的约定：告诉安装器「这是升级」，
 * 它就直接结束旧进程，不再弹一个「程序正在运行，是否关闭」的确认框。
 */
let installing = false;

async function install() {
  if (installing) return { ok: false, error: '安装程序正在启动，稍等一下' };
  if (state.status !== 'downloaded' || !state.file || !fs.existsSync(state.file)) {
    return { ok: false, error: '安装包不在了，重新下载一次' };
  }
  installing = true;
  const file = state.file;
  push({ status: 'installing', error: '' });

  const back = patch => { installing = false; push(Object.assign({ status: 'downloaded' }, patch)); };

  let err = '';
  try { err = await shell.openPath(file); } catch (e) { err = (e && e.message) || String(e); }

  if (err) {
    // shell 打不开（被安全软件拦、关联被改坏）：退回 spawn，仍然不要 windowsHide
    let spawnErr = null;
    try {
      const child = spawn(file, ['--updated'], { detached: true, stdio: 'ignore' });
      child.on('error', e => { spawnErr = e; });
      child.unref();
    } catch (e) { spawnErr = e; }
    if (spawnErr) {
      back({ error: '启动安装程序失败：' + (spawnErr.message || err) });
      return { ok: false, error: '启动安装程序失败：' + (spawnErr.message || err) };
    }
    // spawn 的错误是异步报的，等一拍再决定要不要退出
    await new Promise(r => setTimeout(r, 1200));
    if (spawnErr) {
      back({ error: '启动安装程序失败：' + spawnErr.message });
      return { ok: false, error: '启动安装程序失败：' + spawnErr.message };
    }
  }

  // 安装程序已经起来了，本进程再退出，把 exe 文件的占用让出来
  setTimeout(() => {
    app.quit();
    setTimeout(() => app.exit(0), 1500);   // 有页面拦着退不掉时兜底
  }, 900);
  return { ok: true, launched: true };
}

function startAuto(getWin) {
  winGetter = getWin;
  const cfg = store.load().update || {};
  if (!cfg.auto) return;
  if (timer) clearInterval(timer);
  setTimeout(() => { check({ manual: false }); }, 8000);
  timer = setInterval(() => { check({ manual: false }); }, 6 * 60 * 60 * 1000);
}

function stopAuto() { if (timer) { clearInterval(timer); timer = null; } }

function openReleasePage(url) {
  const u = (url || '').trim();
  if (u && /^https?:\/\//.test(u)) return shell.openExternal(u);
  return shell.openExternal('https://github.com/' + REPO + '/releases');
}

/* 自检：不管版本号是否相同，都把最新 release 的安装包下载一遍并校验 sha256。
   `--check-update --download` 走这里，用来确认下载链路和校验逻辑没问题。 */
async function selfTestDownload() {
  const rel = await findRelease(store.load().update.channel || 'stable');
  const ver = String(rel.tag_name || '').replace(/^v/i, '');
  const asset = pickAsset(rel, ver);
  if (!asset) throw new Error('Release 里没有安装包');
  const dest = path.join(app.getPath('temp'), 'flash-sprint-selftest.exe');
  const r = await downloadAsset(asset.id, dest, () => {});
  const want = String(asset.digest || '').replace(/^sha256:/i, '').toLowerCase();
  const ok = !want || want === r.sha256.toLowerCase();
  try { fs.unlinkSync(dest); } catch (e) {}
  return { ok, version: ver, size: r.size, expect: want, got: r.sha256 };
}

module.exports = { check, download, install, snapshot, startAuto, stopAuto, push, cmp, openReleasePage, selfTestDownload };
