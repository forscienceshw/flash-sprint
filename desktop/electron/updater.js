'use strict';
/* 检查更新：GitHub Releases（由 electron-builder 生成的 latest.yml 驱动）
   手动检查 = 用户点按钮；自动检查 = 启动后延迟一次 + 每 6 小时一次（设置里可关）。 */
const { app, shell } = require('electron');
const store = require('./store');

let up = null;
let state = { status: 'idle', percent: 0, version: '', notes: '', error: '', at: 0 };
let timer = null;
let winGetter = () => null;

function getUpdater() {
  if (up) return up;
  const { autoUpdater } = require('electron-updater');
  up = autoUpdater;
  up.autoDownload = false;
  up.autoInstallOnAppQuit = true;
  up.logger = {
    info: m => console.log('[update]', m),
    warn: m => console.warn('[update]', m),
    error: m => console.error('[update]', m),
    debug: () => {}
  };
  up.on('checking-for-update', () => push({ status: 'checking', error: '' }));
  up.on('update-available', info => push({ status: 'available', version: info.version, notes: notesOf(info), error: '' }));
  up.on('update-not-available', info => push({ status: 'none', version: (info && info.version) || app.getVersion(), error: '' }));
  up.on('download-progress', p => push({ status: 'downloading', percent: Math.round(p.percent || 0), bps: p.bytesPerSecond || 0 }));
  up.on('update-downloaded', info => push({ status: 'downloaded', version: info.version, percent: 100 }));
  up.on('error', e => push({ status: 'error', error: friendly(e) }));
  return up;
}

function notesOf(info) {
  const rn = info && (info.releaseNotes || '');
  if (Array.isArray(rn)) return rn.map(x => x.note || '').join('\n').slice(0, 4000);
  return String(rn || '').replace(/<[^>]+>/g, '').slice(0, 4000);
}

function friendly(e) {
  const m = String((e && e.message) || e || '');
  if (/404|Cannot find latest|no published versions/i.test(m)) return '还没有发布过版本（或 Release 里缺 latest.yml）';
  if (/net::|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(m)) return '连不上 GitHub，检查网络后重试';
  if (/sha512|checksum/i.test(m)) return '安装包校验失败，可能下载不完整，重试一次';
  return m.slice(0, 300);
}

function push(patch) {
  state = Object.assign({}, state, patch, { at: Date.now() });
  const w = winGetter();
  if (w && !w.isDestroyed()) w.webContents.send('update:status', state);
  return state;
}

function snapshot() { return Object.assign({ current: app.getVersion(), packaged: app.isPackaged }, state); }

async function check(opts) {
  const manual = !!(opts && opts.manual);
  if (!app.isPackaged) {
    return push({ status: 'dev', error: '', message: '开发模式不检查更新（打包安装后才会生效）' });
  }
  const cfg = store.load().update || {};
  try {
    const u = getUpdater();
    u.allowPrerelease = cfg.channel === 'beta';
    push({ status: 'checking', error: '', message: manual ? '正在检查…' : '' });
    const r = await u.checkForUpdates();
    const info = r && r.updateInfo;
    if (!info || !info.version) return push({ status: 'none', version: app.getVersion() });
    if (cmp(info.version, app.getVersion()) <= 0) {
      return push({ status: 'none', version: info.version, error: '' });
    }
    if (!manual && cfg.skipped && cmp(info.version, cfg.skipped) <= 0) {
      return push({ status: 'skipped', version: info.version });
    }
    return push({ status: 'available', version: info.version, notes: notesOf(info), error: '' });
  } catch (e) {
    return push({ status: 'error', error: friendly(e) });
  }
}

async function download() {
  try {
    push({ status: 'downloading', percent: 0, error: '' });
    await getUpdater().downloadUpdate();
    return snapshot();
  } catch (e) {
    return push({ status: 'error', error: friendly(e) });
  }
}

function install() {
  if (state.status !== 'downloaded') return { ok: false, error: '还没下载完成' };
  setImmediate(() => getUpdater().quitAndInstall(false, true));
  return { ok: true };
}

/* 版本比较：1.2.10 > 1.2.9；带 v 前缀、带 -beta 都能比 */
function cmp(a, b) {
  const parse = v => String(v || '').replace(/^v/i, '').split(/[-+]/)[0].split('.').map(n => parseInt(n, 10) || 0);
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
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
  const cfg = store.load();
  const repo = (url || '').trim();
  if (repo && /^https?:\/\//.test(repo)) return shell.openExternal(repo);
  const gh = 'https://github.com/forscienceshw/flash-sprint/releases';
   return shell.openExternal(gh);
}

module.exports = { check, download, install, snapshot, startAuto, stopAuto, push, cmp, openReleasePage };
