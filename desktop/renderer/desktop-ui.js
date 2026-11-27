/* 桌面外壳：顶栏 / 设置面板 / 导入向导 / 更新提示
   这个文件只在 Electron 里加载；网页版没有 window.HERMES，直接返回。 */
(function () {
  const H = window.HERMES;
  const APP = window.__APP;
  if (!H || !APP) return;

  let S = (H.boot && H.boot.settings) || {};
  let INFO = null;
  let UPD = { status: 'idle' };
  let deckList = [];
  let lastTab = 'appearance';     // 记住上次看的设置页：再点「设置」回到原处，不从第一页重新找

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toast = m => APP.toast(m);

  /* ---------- 顶栏 ---------- */
  /* 线性图标：比 emoji 干净，颜色跟着 currentColor 走，深浅色主题都不用改 */
  const ICON = {
    bolt: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.3 2.1 4.6 13.4c-.3.4 0 .9.5.9h5.2l-1 7.2c-.1.6.7.9 1 .4l8.8-11.3c.3-.4 0-.9-.5-.9h-5.2l.9-7.2c.1-.6-.7-.9-1-.4Z"/></svg>',
    import: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5v9.5"/><path d="m8.2 9.3 3.8 3.8 3.8-3.8"/><path d="M4.5 15.5v2.7a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2.7"/></svg>',
    update: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.3 12a8.3 8.3 0 1 1-2.5-6"/><path d="M20.4 4.6v5.2h-5.2"/></svg>',
    set: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7.5h5.6"/><path d="M14.4 7.5H20"/><circle cx="12" cy="7.5" r="2.2"/><path d="M4 16.5h3.6"/><path d="M12.4 16.5H20"/><circle cx="10" cy="16.5" r="2.2"/></svg>'
  };

  function mountBar() {
    const wrap = document.querySelector('.wrap');
    const bar = document.createElement('div');
    bar.className = 'deskbar';                  // 老选择器留着，冒烟测试按它找顶栏
    bar.innerHTML =
      '<div class="brand"><span class="mark" aria-hidden="true">' + ICON.bolt + '</span>' +
        '<span class="brandtxt"><b>闪卡冲刺</b><span>桌面版 v' + esc((INFO && INFO.version) || '') + '</span></span></div>' +
      '<div class="grow"></div>' +
      '<button class="navbtn" id="dbImport" title="导入题库或复习资料">' + ICON.import + '<span>导入题库</span></button>' +
      '<button class="navbtn" id="dbUpdate" title="从 GitHub 检查新版本">' + ICON.update + '<span>检查更新</span><i class="dot" id="dbUpDot"></i></button>' +
      '<span class="sep"></span>' +
      '<button class="navbtn primary" id="dbSettings" title="设置（Ctrl+,）">' + ICON.set + '<span>设置</span><span class="kbd">Ctrl+,</span></button>';
    wrap.insertBefore(bar, wrap.firstChild);

    const up = document.createElement('div');
    up.className = 'upbar';
    up.id = 'upbar';
    up.innerHTML = '<span id="upText"></span><div class="grow"></div>' +
      '<button id="upGo" class="btn-primary">下载并安装</button>' +
      '<button id="upSkip" class="btn-line">忽略这个版本</button>' +
      '<button id="upLater" class="btn-line">稍后</button>';
    wrap.insertBefore(up, bar.nextSibling);

    $('#dbSettings').onclick = () => openSettings(lastTab);
    $('#dbImport').onclick = () => openImportMenu();
    $('#dbUpdate').onclick = () => { checkUpdate(true); openSettings('update'); };
    $('#upLater').onclick = () => { up.classList.remove('show'); };
    $('#upSkip').onclick = () => { H.skipVersion(UPD.version); up.classList.remove('show'); };
    $('#upGo').onclick = async () => {
      if (UPD.status === 'downloaded') {
        $('#upGo').disabled = true;
        $('#upGo').textContent = '正在启动…';
        const r = await H.installUpdate();
        if (r && r.ok === false) {
          $('#upGo').disabled = false;
          $('#upGo').textContent = '打开安装向导';
          toast(r.error || '启动安装程序失败');
        }
        return;
      }
      // 下载就地下，不把人拽进设置页；想看去设置 → 更新
      doDownload();
    };
  }

  /* ---------- 设置 ---------- */
  const TABS = [
    ['appearance', '外观'],
    ['study', '学习'],
    ['types', '题型'],
    ['data', '数据与存储'],
    ['llm', '大模型'],
    ['update', '更新'],
    ['about', '关于']
  ];

  function mountSettings() {
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.id = 'sheet';
    sheet.innerHTML =
      '<div class="sheet-head"><h2>设置</h2><div class="grow"></div><button class="x" id="sheetX">×</button></div>' +
      '<div class="sheet-main"><div class="sheet-nav" id="sheetNav"></div><div class="sheet-body" id="sheetBody"></div></div>' +
      '<div class="sheet-foot"><span id="sheetMsg">改动即时生效，也会自动保存</span><div class="grow"></div>' +
      '<button id="sheetReset" class="btn-line">恢复本页默认</button>' +
      '<button id="sheetClose" class="btn-line">关闭</button>' +
      '<button id="sheetSave" class="btn-primary">保存</button></div>';
    document.body.appendChild(sheet);
    $('#sheetNav').innerHTML = TABS.map(([k, n]) => `<button data-tab="${k}">${n}</button>`).join('');
    $$('#sheetNav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
    $('#sheetX').onclick = closeSettings;
    $('#sheetClose').onclick = closeSettings;
    /* 「保存」只落盘、不关面板：设置本来就是即时保存的，这个按钮是把正在编辑、
       还没失焦的输入框一起提交，同时给用户一个明确的「存好了」反馈。
       以前这里是「完成」，点一下整页关掉回首页，用户以为保存就等于退出。 */
    $('#sheetSave').onclick = () => { flushPane(); flash('已保存，可以接着改'); };
    $('#sheetReset').onclick = async () => {
      const tab = $('.sheet-nav button.on').dataset.tab;
      if (!confirm('恢复「' + (TABS.find(t => t[0] === tab) || [])[1] + '」这一页的默认值？')) return;
      const r = await H.resetSettings(tab);
      if (r.ok) { S = r.data.settings; APP.applySettings(S); syncZoom(S); renderPanes(); flash('已恢复默认'); }
    };
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && sheet.classList.contains('open')) closeSettings();
    });
  }

  function showTab(k) {
    lastTab = k || 'appearance';
    $$('#sheetNav button').forEach(b => b.classList.toggle('on', b.dataset.tab === k));
    $$('.pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + k));
    $('#sheetBody').scrollTop = 0;
    if (k === 'data') refreshDecks();
    if (k === 'update') refreshUpdate();
  }

  /* 把当前设置页里所有输入控件提交一遍（change 是各控件自己的保存入口） */
  function flushPane() {
    const pane = document.querySelector('.pane.on');
    if (!pane) return 0;
    let n = 0;
    pane.querySelectorAll('input, select').forEach(el => {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      n++;
    });
    return n;
  }

  function openSettings(tab) {
    document.getElementById('sheet').classList.add('open');
    renderPanes();
    showTab(tab || 'appearance');
  }
  function closeSettings() { document.getElementById('sheet').classList.remove('open'); }

  let msgTimer = null;
  function flash(m, bad) {
    const el = $('#sheetMsg');
    if (!el) return;
    el.textContent = m;
    el.style.color = bad ? 'var(--bad)' : 'var(--ok)';
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { el.textContent = '改完立刻生效，自动保存'; el.style.color = ''; }, 2600);
  }

  // 缩放走原生接口，保存/重置之后都要重新套一次，否则界面回到默认比例但设置里显示的还是旧值
  function syncZoom(s) {
    const v = (s && s.appearance && s.appearance.fontScale) || 1;
    if (H.setZoom) H.setZoom(v);
  }

  async function patch(p, silent) {
    const r = await H.saveSettings(p);
    if (r && r.ok) {
      S = r.data.settings;
      APP.applySettings(S);
      syncZoom(S);
      if (!silent) flash('已保存');
      return S;
    }
    flash((r && r.error) || '保存失败', true);
    return S;
  }

  /* 换题库目录：主进程负责复制文件并落盘，这里只负责把界面同步成新的状态 */
  // 滑块旁边挂一个实时数值：Element 的 range 本身不显示当前值，拖起来全靠猜。
  // 单位跟着参数走（缩放是百分比、宽度圆角是 px），不然会出现「显示 1，说明写 100%」这种对不上。
  const FMT = {
    pct: v => Math.round(v * 100) + '%',
    px: v => v + 'px',
    num: v => String(v)
  };
  const range = (id, val, min, max, step, kind) => {
    const k = kind || 'num';
    return `<span class="rng"><input type="range" id="${id}" data-fmt="${k}" min="${min}" max="${max}" step="${step}" value="${val}">` +
      `<output class="mono small" id="${id}Out">${FMT[k](val)}</output></span>`;
  };

  function renderPanes() {
    const body = $('#sheetBody');
    const a = S.appearance || {}, st = S.study || {}, ty = S.types || {}, llm = S.llm || {}, up = S.update || {};
    body.innerHTML = `
<div class="pane" id="pane-appearance">
  <h3>外观</h3>
  <p class="lead">只影响这台电脑上的显示，不改变题库内容。</p>
  <div class="sec">
    <div class="fld"><div class="lab"><b>主题</b><div class="hint">「跟随系统」会跟着 Windows 的深色模式切换</div></div>
      <div class="ctl"><div class="pill-row" id="themeRow">
        <button data-v="auto">跟随系统</button><button data-v="light">浅色</button><button data-v="dark">深色</button>
      </div></div></div>
    <div class="fld"><div class="lab"><b>界面缩放</b><div class="hint">字太小看不清时调这里，右侧是当前比例</div></div>
      <div class="ctl">${range('rgZoom', a.fontScale || 1, 0.85, 1.3, 0.05, 'pct')}</div></div>
    <div class="fld"><div class="lab"><b>内容宽度</b><div class="hint">宽屏上一行太长会看串行</div></div>
      <div class="ctl">${range('rgWidth', a.maxWidth || 760, 620, 1100, 20, 'px')}</div></div>
    <div class="fld"><div class="lab"><b>卡片圆角</b></div>
      <div class="ctl">${range('rgRadius', a.cardRadius || 14, 0, 22, 2, 'px')}</div></div>
    <div class="fld"><div class="lab"><b>过渡动画</b><div class="hint">关掉会更"硬"，老旧机器建议关</div></div>
      <div class="ctl"><label class="chk"><input type="checkbox" id="ckAnim" ${a.animations !== false ? 'checked' : ''}> 开启</label></div></div>
  </div>
</div>

<div class="pane" id="pane-study">
  <h3>学习节奏</h3>
  <p class="lead">间隔重复的核心参数。改完对之后出的卡生效，已经排好的到期时间不会重排。</p>
  <div class="sec">
    <div class="fld"><div class="lab"><b>复习模式</b><div class="hint">冲刺＝分钟级（考前一夜）；长期＝天级（平时积累）</div></div>
      <div class="ctl"><div class="pill-row" id="modeRow"><button data-v="sprint">今晚冲刺</button><button data-v="long">长期记忆</button></div></div></div>
    <div class="fld"><div class="lab"><b>每批新卡上限</b><div class="hint">0 = 按剩余时间自动算（推荐）</div></div>
      <div class="ctl"><input type="number" id="numNew" min="0" max="500" step="5" value="${st.newLimit || 0}"></div></div>
    <div class="fld"><div class="lab"><b>点几次「会了」算掌握</b><div class="hint">默认 2 次；设 1 会很虚，设 3 会有挫败感</div></div>
      <div class="ctl"><input type="number" id="numMaster" min="1" max="6" step="1" value="${st.masterAt || 2}"></div></div>
  </div>
  <div class="sec">
    <div class="t">冲刺模式（分钟）</div>
    <div class="fld"><div class="lab"><b>「会了」的复习间隔</b><div class="hint">逗号分隔，按顺序递进；最后一个值会一直循环</div></div>
      <div class="ctl"><input type="text" id="txtGoodS" class="mono" value="${(st.goodSprint || []).join(',')}"></div></div>
    <div class="fld"><div class="lab"><b>「不会 / 模糊」的间隔</b><div class="hint">两个值：不会、模糊</div></div>
      <div class="ctl"><input type="text" id="txtBadS" class="mono" value="${(st.badSprint || []).join(',')}"></div></div>
  </div>
  <div class="sec">
    <div class="t">长期模式（天）</div>
    <div class="fld"><div class="lab"><b>「会了」的复习间隔</b></div>
      <div class="ctl"><input type="text" id="txtGoodL" class="mono" value="${(st.goodLong || []).join(',')}"></div></div>
    <div class="fld"><div class="lab"><b>「不会 / 模糊」的间隔</b></div>
      <div class="ctl"><input type="text" id="txtBadL" class="mono" value="${(st.badLong || []).join(',')}"></div></div>
  </div>
</div>

<div class="pane" id="pane-types">
  <h3>题型</h3>
  <p class="lead">题库里混着选择、名解、论述、填空和速判，这里定默认先啃哪一类。</p>
  <div class="sec">
    <div class="fld"><div class="lab"><b>首页默认题型</b><div class="hint">等价于首页那个「只背某一种题型」，只是记住你的偏好</div></div>
      <div class="ctl"><select id="selTy">
        <option value="">不限题型</option><option value="essay">论述/简答/病例</option><option value="nm">名词解释</option>
        <option value="fill">填空题</option><option value="mc">选择题</option><option value="pt">要点速判</option><option value="qa">小问答</option>
      </select></div></div>
    <div class="fld"><div class="lab"><b>显示「要点速判」入口</b><div class="hint">把论述题的分点变成四选一，用来查漏；关掉首页就不显示这个按钮</div></div>
      <div class="ctl"><label class="chk"><input type="checkbox" id="ckPt" ${ty.ptEnabled !== false ? 'checked' : ''}> 显示</label></div></div>
  </div>
</div>

<div class="pane" id="pane-data">
  <h3>数据与存储</h3>
  <p class="lead">题库、复习进度、设置、缓存都放在同一个目录里，默认是软件所在盘的 <b>FlashSprintData</b> 文件夹，不占 C 盘。换电脑时用「导出」带走。</p>
  <div class="sec">
    <div class="t">数据目录</div>
    <div class="fld"><div class="lab"><b>当前位置</b><div class="hint">题库、进度、设置、缓存都在这里；换位置会连数据一起搬过去并重启</div></div>
      <div class="ctl wide mono small" id="dirNow" style="text-align:left;word-break:break-all;line-height:1.7">…</div></div>
    <div class="btns">
      <button id="btPickDir">换个位置…</button>
      <button id="btOpenDecks">打开这个目录</button>
    </div>
    <div class="note plain" id="dirHint">切换时会把现有数据复制过去（缓存不复制），完成后软件自动重启；原目录的文件不会删。</div>
  </div>
  <div class="sec">
    <div class="t">题库（${deckList.length}）</div>
    <div id="deckTable" class="small">正在读取…</div>
    <div class="btns"><button id="btOpenData">打开数据目录</button><button id="btOpenLog">打开日志</button></div>
  </div>
  <div class="sec">
    <div class="t">进度</div>
    <div class="btns">
      <button id="btExportProg">导出复习进度</button>
      <button id="btImportProg">导入复习进度</button>
      <button class="danger" id="btClearProg">清空复习进度</button>
    </div>
    <div class="note plain">进度存在本机数据目录里；换电脑 / 重装前先导出。</div>
  </div>
</div>

<div class="pane" id="pane-llm">
  <h3>大模型接入</h3>
  <p class="lead">只有「资料 → 题库」这一个功能会用到它：把你的资料分块发给模型整理成题目。不填也能用软件的全部背诵功能。</p>
  <div class="sec">
    <div class="fld"><div class="lab"><b>服务商</b><div class="hint">选完自动填接口地址和常用模型，也可以自己改</div></div>
      <div class="ctl"><select id="selProv"></select></div></div>
    <div class="fld"><div class="lab"><b>接口地址（baseURL）</b><div class="hint">OpenAI 兼容格式，一般以 /v1 结尾</div></div>
      <div class="ctl"><input type="text" id="txtBase" class="mono" value="${esc(llm.baseURL || '')}"></div></div>
    <div class="fld"><div class="lab"><b>模型名</b><div class="hint">例如 deepseek-chat / gpt-4o-mini / qwen-plus</div></div>
      <div class="ctl"><input type="text" id="txtModel" class="mono" value="${esc(llm.model || '')}"></div></div>
    <div class="fld"><div class="lab"><b>API Key</b><div class="hint">加密后只存这台电脑；换机器要重填</div></div>
      <div class="ctl"><div class="sub2"><input type="password" id="txtKey" placeholder="${llm.hasKey ? '已保存 ' + esc(llm.apiKey) + '（留空不改）' : '粘贴你的 API Key'}"><button id="btEye" class="btn-line" style="padding:8px 10px">显示</button></div></div></div>
    <div class="fld"><div class="lab"><b>测试连接</b><div class="hint">会发一个 20 token 的请求验证 Key 与地址</div></div>
      <div class="ctl"><button id="btTest" class="btn-primary" style="width:100%">测试连接</button></div></div>
    <div id="llmMsg"></div>
  </div>
  <div class="sec">
    <div class="t">生成参数</div>
    <div class="fld"><div class="lab"><b>温度</b><div class="hint">越低越保守、越贴原文；出题建议 0.2~0.4</div></div>
      <div class="ctl">${range('rgTemp', llm.temperature == null ? 0.3 : llm.temperature, 0, 1, 0.05)}</div></div>
    <div class="fld"><div class="lab"><b>单次最大输出 tokens</b></div>
      <div class="ctl"><input type="number" id="numMaxTok" min="500" max="16000" step="500" value="${llm.maxTokens || 4000}"></div></div>
    <div class="fld"><div class="lab"><b>每块字数</b><div class="hint">资料太长会分块；4000 字比较稳，模型上下文小就调小</div></div>
      <div class="ctl"><input type="number" id="numChunk" min="1000" max="12000" step="500" value="${llm.chunkChars || 4000}"></div></div>
    <div class="fld"><div class="lab"><b>并发请求数</b><div class="hint">2 比较稳；调高会快，但更容易被限流</div></div>
      <div class="ctl"><input type="number" id="numConc" min="1" max="4" step="1" value="${llm.concurrency || 2}"></div></div>
    <div class="fld"><div class="lab"><b>请求超时（秒）</b></div>
      <div class="ctl"><input type="number" id="numTimeout" min="30" max="600" step="10" value="${Math.round((llm.timeout || 180000) / 1000)}"></div></div>
  </div>
  <div class="sec">
    <div class="t">没有 API Key？</div>
    <p class="lead" style="margin-bottom:10px">用网页版大模型（DeepSeek / 豆包 / ChatGPT 都行）生成题库，再把 JSON 导进来。下面这段提示词已经按软件的题库格式写好了。</p>
    <div class="btns"><button id="btPrompt" class="btn-primary">生成推荐提示词</button><button id="btPromptHelp" class="btn-line">怎么用？</button></div>
  </div>
</div>

<div class="pane" id="pane-update">
  <h3>更新</h3>
  <p class="lead">从 GitHub Releases 检查新版本。下载完会问你要不要立刻重启安装。</p>
  <div class="sec">
    <div class="fld"><div class="lab"><b>当前版本</b><div class="hint" id="verLine">v${esc((INFO && INFO.version) || '')}</div></div>
      <div class="ctl"><button id="btCheck" class="btn-primary" style="width:100%">检查更新</button></div></div>
    <div class="fld"><div class="lab"><b>启动时自动检查</b><div class="hint">每 6 小时最多一次，不打扰你背卡</div></div>
      <div class="ctl"><label class="chk"><input type="checkbox" id="ckAuto" ${up.auto !== false ? 'checked' : ''}> 开启</label></div></div>
    <div class="fld"><div class="lab"><b>更新通道</b><div class="hint">Beta 会收到预发布版本</div></div>
      <div class="ctl"><div class="pill-row" id="chanRow"><button data-v="stable">稳定版</button><button data-v="beta">Beta</button></div></div></div>
    <div id="upBox"></div>
    <div class="btns"><button id="btRelease" class="btn-line">打开 Release 页面</button></div>
  </div>
</div>

<div class="pane" id="pane-about">
  <h3>关于</h3>
  <p class="lead">一个单机运行的医学考点闪卡工具：间隔重复、要点速判、资料自动出题。</p>
  <div class="sec">
    <div class="fld"><div class="lab"><b>版本</b></div><div class="ctl mono" id="aboutVer">v${esc((INFO && INFO.version) || '')}</div></div>
    <div class="fld"><div class="lab"><b>运行环境</b></div><div class="ctl wide mono small" id="aboutEnv" style="text-align:left">…</div></div>
    <div class="fld"><div class="lab"><b>数据目录</b></div><div class="ctl"><button id="btData2" style="width:100%">打开</button></div></div>
    <div class="fld"><div class="lab"><b>日志</b></div><div class="ctl"><button id="btLog2" style="width:100%">打开</button></div></div>
    <div class="fld"><div class="lab"><b>项目主页</b></div><div class="ctl"><button id="btGh" style="width:100%">GitHub</button></div></div>
    <div class="fld"><div class="lab"><b>许可</b></div><div class="ctl small">MIT</div></div>
  </div>
  <div class="note plain">所有资料与进度都留在本机；只有你主动点「生成题库」时，分块文本才会发给你自己配置的模型服务。</div>
</div>`;
    bindPanes();
    renderValues();
  }

  function renderValues() {
    const a = S.appearance || {}, st = S.study || {}, ty = S.types || {}, llm = S.llm || {}, up = S.update || {};
    $$('#themeRow button').forEach(b => b.classList.toggle('on', (a.theme || 'auto') === b.dataset.v));
    $$('#modeRow button').forEach(b => b.classList.toggle('on', (st.mode || 'sprint') === b.dataset.v));
    $$('#chanRow button').forEach(b => b.classList.toggle('on', (up.channel || 'stable') === b.dataset.v));
    const selTy = $('#selTy'); if (selTy) selTy.value = ty.defaultTy || '';
    const dirNow = $('#dirNow');
    if (dirNow) dirNow.textContent = (INFO && INFO.userData) || '（读取中）';
    const selProv = $('#selProv');
    if (selProv && !selProv.options.length) {
      const ps = (INFO && INFO.providers) || H.boot.providers || {};
      selProv.innerHTML = Object.keys(ps).map(k => `<option value="${k}">${esc(ps[k].name || k)}</option>`).join('');
    }
    if (selProv) selProv.value = llm.provider || 'deepseek';
    $('#verLine') && ($('#verLine').textContent = 'v' + ((INFO && INFO.version) || ''));
  }

  function bindPanes() {
    // 所有滑块的实时数值（见 range() 里的 <output id="xxxOut">）
    $$('input[type="range"]').forEach(r => {
      const out = document.getElementById(r.id + 'Out');
      if (!out) return;
      const f = FMT[r.dataset.fmt] || FMT.num;
      r.addEventListener('input', () => { out.textContent = f(r.value); });
    });
    // 外观
    $$('#themeRow button').forEach(b => b.onclick = () => { $$('#themeRow button').forEach(x => x.classList.remove('on')); b.classList.add('on'); patch({ appearance: { theme: b.dataset.v } }); });
    const zoom = $('#rgZoom'), width = $('#rgWidth'), radius = $('#rgRadius');
    const debounce = (fn, ms) => { let t; return v => { clearTimeout(t); t = setTimeout(() => fn(v), ms); }; };
    zoom.oninput = () => {
      // 桌面版交给 Electron 原生缩放（缩放整个窗口内容），网页版才用 CSS 变量；
      // 两边同时上会叠成平方，拖动一格变两格。数值显示由通用 output 负责，这里不再改文案。
      if (window.HERMES && H.setZoom) H.setZoom(+zoom.value);
      else document.documentElement.style.setProperty('--zoom', zoom.value);
    };
    zoom.onchange = debounce(() => patch({ appearance: { fontScale: +zoom.value } }, true), 150);
    width.oninput = () => document.documentElement.style.setProperty('--maxw', width.value + 'px');
    width.onchange = debounce(() => patch({ appearance: { maxWidth: +width.value } }, true), 150);
    radius.oninput = () => document.documentElement.style.setProperty('--radius', radius.value + 'px');
    radius.onchange = debounce(() => patch({ appearance: { cardRadius: +radius.value } }, true), 150);
    $('#ckAnim').onchange = e => patch({ appearance: { animations: e.target.checked } });

    // 学习
    $$('#modeRow button').forEach(b => b.onclick = () => {
      $$('#modeRow button').forEach(x => x.classList.remove('on')); b.classList.add('on');
      patch({ study: { mode: b.dataset.v } });
      APP.CFG.mode = b.dataset.v; APP.ST.cfg.mode = b.dataset.v; APP.save();
      $$('.chip[data-mode]').forEach(x => x.classList.toggle('on', x.dataset.mode === b.dataset.v));
    });
    $('#numNew').onchange = e => patch({ study: { newLimit: Math.max(0, +e.target.value || 0) } });
    $('#numMaster').onchange = e => patch({ study: { masterAt: Math.min(6, Math.max(1, +e.target.value || 2)) } });
    const nums = (v, def) => {
      const a = String(v || '').split(/[,，\s]+/).map(x => parseFloat(x)).filter(x => isFinite(x) && x > 0);
      return a.length ? a : def;
    };
    $('#txtGoodS').onchange = e => patch({ study: { goodSprint: nums(e.target.value, [8, 20, 50, 120, 300, 600]) } });
    $('#txtBadS').onchange = e => patch({ study: { badSprint: nums(e.target.value, [1, 3]) } });
    $('#txtGoodL').onchange = e => patch({ study: { goodLong: nums(e.target.value, [2, 4, 7, 15, 30, 60]) } });
    $('#txtBadL').onchange = e => patch({ study: { badLong: nums(e.target.value, [1, 2]) } });

    // 题型：改完立刻套到首页，不用重启
    $('#selTy').onchange = async e => {
      await patch({ types: { defaultTy: e.target.value } });
      APP.CFG.ty = e.target.value; APP.ST.cfg.ty = e.target.value; APP.save(); APP.renderHome();
    };
    $('#ckPt').onchange = async e => {
      await patch({ types: { ptEnabled: e.target.checked } });
      const btn = document.getElementById('rushPt');
      if (btn) btn.style.display = e.target.checked ? '' : 'none';
    };

    // 数据
    $('#btOpenData').onclick = () => H.openDataDir();
    $('#btOpenLog').onclick = () => H.openLogDir();
    $('#btPickDir').onclick = async () => {
      const r = await H.pickDataRoot();
      if (!r || !r.ok) return;                 // 用户取消选目录
      const c = await H.changeDataDir(r.dir);
      if (!c || !c.ok) { if (c && !c.canceled) toast(c.error || '切换失败'); return; }
      $('#dirNow').textContent = c.dir;
      $('#dirHint').textContent = `已复制 ${c.copied || 0} 个文件，正在重启…（重启后还会回到这一页）`;
      H.restartApp('data');
    };
    $('#btOpenDecks').onclick = () => H.openDataDir();
    $('#btExportProg').onclick = () => $('#mgExportProg').click();
    $('#btImportProg').onclick = () => $('#mgImportProg').click();
    $('#btClearProg').onclick = () => {
      if (!confirm('清空所有复习进度？题库会保留。')) return;
      APP.ST.progress = {}; APP.save(); APP.renderHome(); toast('进度已清空');
    };

    // 大模型
    $('#selProv').onchange = e => {
      const p = ((INFO && INFO.providers) || H.boot.providers || {})[e.target.value] || {};
      if (p.baseURL) $('#txtBase').value = p.baseURL;
      if (p.model) $('#txtModel').value = p.model;
      patch({ llm: { provider: e.target.value, baseURL: p.baseURL || S.llm.baseURL, model: p.model || S.llm.model } });
    };
    $('#txtBase').onchange = e => patch({ llm: { baseURL: e.target.value.trim() } });
    $('#txtModel').onchange = e => patch({ llm: { model: e.target.value.trim() } });
    $('#btEye').onclick = () => { const i = $('#txtKey'); i.type = i.type === 'password' ? 'text' : 'password'; };
    $('#txtKey').onchange = async e => {
      const v = e.target.value.trim();
      if (!v) return;
      await patch({ llm: { apiKey: v } });
      e.target.value = '';
      e.target.placeholder = '已保存（' + ((S.llm && S.llm.apiKey) || '') + '）';
    };
    $('#btTest').onclick = async () => {
      const box = $('#llmMsg');
      const key = $('#txtKey').value.trim();
      box.innerHTML = '<div class="note plain">正在测试…</div>';
      const r = await H.testLLM({ baseURL: $('#txtBase').value.trim(), model: $('#txtModel').value.trim(), apiKey: key || undefined });
      if (r && r.ok) box.innerHTML = `<div class="note ok">连接成功，用时 ${r.ms} ms，模型 ${esc(r.model || '')}</div>`;
      else box.innerHTML = `<div class="note bad">失败：${esc((r && r.error) || '未知错误')}</div>`;
    };
    const temp = $('#rgTemp');
    temp.onchange = () => patch({ llm: { temperature: +temp.value } }, true);
    $('#numMaxTok').onchange = e => patch({ llm: { maxTokens: +e.target.value || 4000 } });
    $('#numChunk').onchange = e => patch({ llm: { chunkChars: +e.target.value || 4000 } });
    $('#numConc').onchange = e => patch({ llm: { concurrency: Math.min(4, Math.max(1, +e.target.value || 2)) } });
    $('#numTimeout').onchange = e => patch({ llm: { timeout: (Math.min(600, Math.max(30, +e.target.value || 180))) * 1000 } });
    $('#btPrompt').onclick = async () => openPromptModal(await promptFromMain('', ''));
    $('#btPromptHelp').onclick = () => showPromptHelp();

    // 更新
    $('#btCheck').onclick = () => checkUpdate(true);
    $('#ckAuto').onchange = e => patch({ update: { auto: e.target.checked } });
    $$('#chanRow button').forEach(b => b.onclick = () => {
      $$('#chanRow button').forEach(x => x.classList.remove('on')); b.classList.add('on');
      patch({ update: { channel: b.dataset.v } });
    });
    $('#btRelease').onclick = () => H.openRelease('https://github.com/forscienceshw/flash-sprint/releases');

    // 关于
    H.version().then(v => {
      if (!v || !v.ok) return;
      $('#aboutVer').textContent = 'v' + v.version;
      $('#aboutEnv').textContent = 'Electron ' + v.electron + ' / Chromium ' + v.chrome;
      const cur = 'v' + v.version;
      if ($('#verLine')) $('#verLine').textContent = cur;
      if ($('#aboutVer')) $('#aboutVer').textContent = cur;
    });
    $('#btData2').onclick = () => H.openDataDir();
    $('#btLog2').onclick = () => H.openLogDir();
    $('#btGh').onclick = () => H.openRelease('https://github.com/forscienceshw/flash-sprint');
  }

  async function refreshDecks() {
    const r = await H.listDecks();
    deckList = (r && r.decks) || [];
    const box = $('#deckTable');
    if (!box) return;
    if (!deckList.length) { box.innerHTML = '<div class="note plain">还没有题库。点上方「导入」传一份复习资料试试。</div>'; return; }
    box.innerHTML = deckList.map(d => `
      <div class="fitem" style="margin-bottom:6px">
        <div class="grow"><div class="nm">${esc(d.name)} <span class="meta">${d.source === 'builtin' ? '内置' : '导入'}</span></div>
        <div class="meta">${d.cards} 张 · ${Object.entries(d.byTy || {}).map(([k, v]) => k + ' ' + v).join(' / ')}</div></div>
        <button data-exp="${esc(d.name)}" class="btn-line">导出</button>
        ${d.source === 'user' ? `<button data-del="${esc(d.name)}" class="btn-line danger">删除</button>` : ''}
      </div>`).join('');
    $$('#deckTable [data-exp]').forEach(b => b.onclick = async () => {
      const r2 = await H.exportDeck(b.dataset.exp);
      if (r2 && r2.ok) toast('已导出到 ' + r2.file); else if (r2 && r2.error) toast(r2.error);
    });
    $$('#deckTable [data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('删除题库「' + b.dataset.del + '」？卡片和它的进度都会失效（文件会从磁盘删掉）。')) return;
      await H.deleteDeck(b.dataset.del);
      toast('已删除');
      await reloadDecks();
      refreshDecks();
      openSettings('data');
    });
  }

  async function reloadDecks() {
    const r = await H.loadAllDecks();
    if (!r || !r.ok) return;
    APP.ST.decks = r.decks || [];             // 内置 + 用户导入，全在文件里
    APP.rebuildAll();
    const names = APP.allDeckNames();
    const prev = (APP.CFG.sel || []).filter(n => names.includes(n));
    APP.CFG.sel = prev.length ? prev : names.slice();   // 第一次启动默认全选
    APP.ST.cfg.sel = APP.CFG.sel;
    APP.save();
    APP.renderHome();
  }

  /* ---------- 提示词 ---------- */
  function openPromptModal(prefill) {
    let m = document.getElementById('promptModal');
    if (!m) {
      m = document.createElement('div');
      m.className = 'modal';
      m.id = 'promptModal';
      m.innerHTML = `<div class="box"><header>推荐提示词<span class="grow"></span><button class="btn-line" id="pmX">×</button></header>
        <div class="body">
          <div class="note plain" style="margin:0 0 10px">三步：① 复制下面这段；② 粘到 DeepSeek / 豆包 / ChatGPT 的网页版，把资料贴在「【资料原文】」后面发出去；③ 把它回的 JSON 存成 .json 文件，回到这里用「导入题库」。</div>
          <textarea class="prompt" id="pmText"></textarea>
        </div>
        <footer><span class="grow"></span><button id="pmCopy" class="btn-primary">复制</button><button id="pmFile" class="btn-line">存成 .txt</button></footer></div>`;
      document.body.appendChild(m);
      $('#pmX').onclick = () => m.classList.remove('open');
      $('#pmCopy').onclick = async () => {
        try { await navigator.clipboard.writeText($('#pmText').value); toast('已复制，去网页版粘贴吧'); }
        catch (e) { $('#pmText').select(); document.execCommand('copy'); toast('已复制'); }
      };
      $('#pmFile').onclick = () => {
        const blob = new Blob([$('#pmText').value], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = '闪卡题库-提示词.txt'; a.click();
      };
    }
    $('#pmText').value = prefill || '';
    m.classList.add('open');
  }

  function showPromptHelp() {
    let m = document.getElementById('helpModal');
    if (!m) {
      m = document.createElement('div');
      m.className = 'modal'; m.id = 'helpModal';
      m.innerHTML = `<div class="box"><header>没有 API 也能用<span class="grow"></span><button class="btn-line" id="hmX">×</button></header>
        <div class="body" style="font-size:13px;line-height:1.8">
          <p><b>为什么要有这条路？</b>自动出题要调模型，模型按 token 收费。如果你只是偶尔做一次题库，用网页版免费额度就够了。</p>
          <p><b>具体步骤</b></p>
          <p>1. 点「生成推荐提示词」，复制那段文字。</p>
          <p>2. 打开 DeepSeek / 豆包 / Kimi / ChatGPT 的网页版，把提示词粘进去，再把你老师给的资料粘在「【资料原文】」下面。</p>
          <p>3. 它回一段 JSON。新建一个文本文件，把 JSON 原样存进去，扩展名改成 <code>.json</code>。</p>
          <p>4. 回到软件，顶栏「导入 → 导入 JSON 题库」，选这个文件即可。</p>
          <p class="small">资料很长时，让它「先出前 40 题」，然后说「继续」，分几次拿完，最后合成一个 JSON 数组。</p>
        </div>
        <footer><button id="hmOk" class="btn-primary">知道了</button></footer></div>`;
      document.body.appendChild(m);
      $('#hmX').onclick = () => m.classList.remove('open');
      $('#hmOk').onclick = () => m.classList.remove('open');
    }
    m.classList.add('open');
  }

  /* ---------- 导入 ---------- */
  const W = { step: 1, files: [], parsed: [], text: '', name: '', types: ['essay', 'nm', 'fill', 'qa'], result: null, busy: false, logs: [] };

  function openImportMenu() {
    let m = document.getElementById('importMenu');
    if (!m) {
      m = document.createElement('div');
      m.className = 'modal'; m.id = 'importMenu';
      m.innerHTML = `<div class="box" style="width:min(460px,100%)"><header>导入<span class="grow"></span><button class="btn-line" id="imX">×</button></header>
        <div class="body" style="display:flex;flex-direction:column;gap:8px">
          <button class="btn-primary" id="imMat" style="padding:12px">用复习资料生成题库（需要 API Key）</button>
          <button id="imJson" style="padding:12px">导入 JSON 题库文件（不需要 Key）</button>
          <button id="imPrompt" style="padding:12px">生成推荐提示词（去网页版生成）</button>
        </div></div>`;
      document.body.appendChild(m);
      $('#imX').onclick = () => m.classList.remove('open');
      $('#imMat').onclick = () => { m.classList.remove('open'); openWizard(); };
      $('#imJson').onclick = () => { m.classList.remove('open'); pickJson(); };
      $('#imPrompt').onclick = async () => { m.classList.remove('open'); openPromptModal(await promptFromMain('', '')); };
    }
    m.classList.add('open');
  }

  function pickJson() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json';
    inp.onchange = () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        let j;
        try { j = JSON.parse(r.result); } catch (e) { return toast('不是合法的 JSON：' + e.message); }
        let decksArr = [];
        if (Array.isArray(j)) decksArr = [{ name: f.name.replace(/\.json$/i, ''), cards: j }];
        else if (j.decks) decksArr = j.decks;
        else if (j.cards) decksArr = [{ name: j.name || f.name.replace(/\.json$/i, ''), cards: j.cards }];
        else return toast('JSON 里没有 cards 或 decks 字段');
        let total = 0, bad = [];
        for (const d of decksArr) {
          const v = await H.validateDeck(d);
          if (!v.ok) { bad.push((d.name || '未命名') + '：' + (v.errors[0] || '')); continue; }
          const s = await H.saveDeck(d, { replace: false });
          if (s.ok) total += d.cards.length; else bad.push((d.name || '') + '：' + s.error);
        }
        await reloadDecks();
        toast(bad.length ? `导入 ${total} 张，${bad.length} 个题库有问题：${bad[0]}` : `已导入 ${total} 张`);
      };
      r.readAsText(f, 'utf-8');
    };
    inp.click();
  }

  function openWizard() {
    let w = document.getElementById('wiz');
    if (!w) {
      w = document.createElement('div');
      w.className = 'wiz'; w.id = 'wiz';
      w.innerHTML = `
<div class="wiz-head"><h2>用资料生成题库</h2>
  <div class="steps" id="wizSteps"><span data-s="1"><i>1</i>选资料</span><span data-s="2"><i>2</i>生成</span><span data-s="3"><i>3</i>入库</span></div>
  <div class="grow"></div><button class="btn-line" id="wizX">×</button></div>
<div class="wiz-body"><div class="inner">
  <div class="wstep" id="wstep1">
    <div class="drop" id="dropZone"><b>把复习资料拖进来</b><div class="small">支持 .docx / .pdf / .txt / .md，可以一次多份</div>
      <div style="margin-top:12px"><button class="btn-primary" id="btPick">选择文件</button></div>
      <div class="small" style="margin-top:8px">只在本机解析；点「开始生成」前不会联网</div></div>
    <div class="filelist" id="fileList"></div>
  </div>
  <div class="wstep" id="wstep2">
    <div class="grid2">
      <div class="sec"><div class="t">题库名</div><input type="text" id="wizName" placeholder="例如：内科学（老师划重点）" style="width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:var(--ink);font:inherit;font-size:13px"></div>
      <div class="sec"><div class="t">题型侧重</div>
        <div class="chkline" id="wizTypes">
          <label><input type="checkbox" value="essay" checked>论述</label>
          <label><input type="checkbox" value="nm">名解</label>
          <label><input type="checkbox" value="fill">填空</label>
          <label><input type="checkbox" value="qa" checked>小问答</label>
          <label><input type="checkbox" value="mc">选择</label>
        </div></div>
    </div>
    <div class="sec" style="margin-top:12px"><div class="t">规模</div>
      <div class="small" id="wizPlan">—</div>
      <div class="note plain" id="wizLlm"></div>
    </div>
    <div class="sec" style="margin-top:12px">
      <div class="prog"><i id="wizProg"></i></div>
      <div class="small" id="wizStat">等待开始</div>
      <div class="log" id="wizLog"></div>
    </div>
  </div>
  <div class="wstep" id="wstep3">
    <div class="sec" id="wizResult"></div>
    <div class="sec"><div class="t">预览</div><div id="wizPreview"></div></div>
  </div>
</div></div>
<div class="wiz-foot"><span class="stat" id="wizFoot">共 0 份资料</span><span class="stat" id="wizMsg"></span><div class="grow"></div>
  <button class="btn-line" id="wizPrev">上一步</button>
  <button class="btn-primary" id="wizNext">下一步</button>
  <button class="btn-line" id="wizCancel" style="display:none">取消生成</button>
</div>`;
      document.body.appendChild(w);
      $('#wizX').onclick = () => { if (W.busy && !confirm('正在生成，确定中断？')) return; closeWizard(); };
      $('#wizPrev').onclick = () => setStep(W.step - 1);
      $('#wizNext').onclick = onNext;
      $('#wizCancel').onclick = async () => { await H.cancelImport(); $('#wizMsg').textContent = '已请求取消…'; };
      $('#btPick').onclick = async () => {
        const r = await H.pickMaterialFiles();
        if (r && r.ok) addFiles(r.files);
      };
      const dz = $('#dropZone');
      ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('hot'); }));
      ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('hot'); }));
      dz.addEventListener('drop', e => {
        const fs = Array.from(e.dataTransfer.files || []).map(f => f.path).filter(Boolean);
        if (fs.length) addFiles(fs);
      });
      $('#wizName').onchange = e => { W.name = e.target.value.trim(); };
      $$('#wizTypes input').forEach(i => i.onchange = () => { W.types = $$('#wizTypes input:checked').map(x => x.value); });
    }
    W.step = 1; W.files = []; W.parsed = []; W.text = ''; W.result = null; W.busy = false; W.logs = [];
    $('#fileList').innerHTML = ''; $('#wizLog').innerHTML = ''; $('#wizProg').style.width = '0';
    $('#wizStat').textContent = '等待开始'; $('#wizMsg').textContent = '';
    w.classList.add('open');
    setStep(1);
    refreshLlmNote();
  }
  function closeWizard() {
    if (W.busy) H.cancelImport();          // 关窗 = 放弃这次生成，别让模型在后台继续烧 token
    const w = document.getElementById('wiz');
    if (w) w.classList.remove('open');
    W.busy = false;
  }

  function setStep(n) {
    W.step = Math.max(1, Math.min(3, n));
    $$('.wstep').forEach(s => s.classList.remove('on'));
    $('#wstep' + W.step).classList.add('on');
    $$('#wizSteps span').forEach(s => {
      const k = +s.dataset.s;
      s.classList.toggle('on', k === W.step);
      s.classList.toggle('done', k < W.step);
    });
    $('#wizPrev').style.visibility = W.step === 1 ? 'hidden' : 'visible';
    $('#wizNext').textContent = W.step === 1 ? '下一步' : (W.step === 2 ? '开始生成' : '导入题库');
    $('#wizNext').disabled = false;
    if (W.step === 2) { refreshLlmNote(); updatePlan(); }
    if (W.step === 3) renderResult();
  }

  function refreshLlmNote() {
    const el = $('#wizLlm'); if (!el) return;
    const has = S.llm && S.llm.hasKey;
    if (has) {
      el.className = 'note ok';
      el.innerHTML = '已配置模型：<b>' + esc(S.llm.model) + '</b> @ ' + esc(S.llm.baseURL) + '。点「开始生成」后会自动分块出题。';
    } else {
      el.className = 'note bad';
      el.innerHTML = '还没填 API Key。<button class="btn-line" id="wizGoLlm" style="margin-left:6px;padding:3px 9px">去设置</button>' +
        '<button class="btn-line" id="wizGoPrompt" style="margin-left:6px;padding:3px 9px">用网页版生成（免费）</button>';
      const a = $('#wizGoLlm'); if (a) a.onclick = () => { closeWizard(); openSettings('llm'); };
      const b = $('#wizGoPrompt'); if (b) b.onclick = async () => openPromptModal(await promptFromMain(W.name, W.text));
    }
  }

  function addFiles(paths) {
    const extOk = /\.(docx?|pdf|txt|md|markdown)$/i;
    paths.forEach(p => { if (extOk.test(p) && !W.files.includes(p)) W.files.push(p); });
    parseNow();
  }

  async function parseNow() {
    if (!W.files.length) { renderFiles(); return; }
    $('#wizMsg').textContent = '正在解析…';
    const r = await H.parseFiles(W.files);
    W.parsed = (r && r.files) || [];
    W.text = W.parsed.filter(f => f.ok).map(f => '【' + f.file + '】\n' + f.text).join('\n\n');
    if (!W.name) {
      const first = W.parsed.find(f => f.ok);
      if (first) W.name = first.file.replace(/\.[^.]+$/, '');
    }
    $('#wizMsg').textContent = '';
    renderFiles();
    updatePlan();
  }

  function renderFiles() {
    const box = $('#fileList');
    if (!box) return;
    if (!W.parsed.length) { box.innerHTML = ''; $('#wizFoot').textContent = '共 0 份资料'; return; }
    box.innerHTML = W.parsed.map((f, i) => `
      <div class="fitem">
        <div class="grow">
          <div class="nm">${esc(f.file)}</div>
          <div class="meta">${f.ok ? (f.chars || 0) + ' 字' + (f.pages ? ' · ' + f.pages + ' 页' : '') : '<span class="bad">解析失败：' + esc(f.error || '') + '</span>'}</div>
          ${f.ok && f.warnings && f.warnings.length ? '<div class="meta bad">' + esc(f.warnings.join('；')) + '</div>' : ''}
        </div>
        <button class="btn-line" data-rm="${i}">移除</button>
      </div>`).join('');
    $$('#fileList [data-rm]').forEach(b => b.onclick = () => {
      const i = +b.dataset.rm;
      const f = W.parsed[i];
      W.parsed.splice(i, 1);
      W.files = W.files.filter(x => !x.endsWith(f.file));
      W.text = W.parsed.filter(x => x.ok).map(x => '【' + x.file + '】\n' + x.text).join('\n\n');
      renderFiles(); updatePlan();
    });
    const ok = W.parsed.filter(f => f.ok);
    $('#wizFoot').textContent = `共 ${W.parsed.length} 份资料 · 可用 ${ok.length} 份 · ${ok.reduce((a, f) => a + (f.chars || 0), 0)} 字`;
  }

  async function updatePlan() {
    const el = $('#wizPlan'); if (!el) return;
    const chars = W.text.replace(/\s/g, '').length;
    if (!chars) { el.textContent = '先选一份资料'; return; }
    const r = await H.previewChunks(W.text);
    const n = (r && r.plan && r.plan.chunks) || 0;
    el.innerHTML = `资料 ${chars} 字，按每块 ${(S.llm && S.llm.chunkChars) || 4000} 字切成 <b>${n}</b> 块，约 ${n * 2} 次模型调用。`;
    $('#wizName') && ($('#wizName').value = W.name || '');
  }

  async function onNext() {
    if (W.step === 1) {
      if (!W.parsed.some(f => f.ok)) return toast('先选一份能读出文字的资料');
      const nm = ($('#wizName').value || '').trim();
      if (nm) W.name = nm;
      setStep(2);
      return;
    }
    if (W.step === 2) {
      if (W.busy) return;
      if (!W.text) return toast('没有可用文字');
      const name = ($('#wizName').value || '').trim() || W.name || '导入题库';
      W.name = name;
      W.types = $$('#wizTypes input:checked').map(x => x.value);
      if (!W.types.length) return toast('至少选一种题型');
      W.busy = true;
      $('#wizNext').disabled = true;
      $('#wizCancel').style.display = '';
      $('#wizProg').style.width = '0';
      $('#wizLog').innerHTML = '';
      W.logs = [];
      try {
        const r = await H.generateImport({ text: W.text, subject: name, types: W.types, chunkChars: (S.llm && S.llm.chunkChars) || 4000, concurrency: (S.llm && S.llm.concurrency) || 2, maxTokens: (S.llm && S.llm.maxTokens) || 4000 });
        W.result = r;
        if (!r || r.ok === false) {
          $('#wizMsg').textContent = (r && r.error) || '生成失败';
          return;
        }
        W.result = r;
        setStep(3);
      } finally {
        W.busy = false;
        $('#wizNext').disabled = false;
        $('#wizCancel').style.display = 'none';
      }
      return;
    }
    if (W.step === 3) {
      if (!W.result || !W.result.deck) return;
      const s = await H.saveDeck(W.result.deck, { replace: false });
      if (!s.ok) return toast('入库失败：' + s.error);
      await reloadDecks();
      toast('已导入 ' + W.result.deck.cards.length + ' 张到「' + W.result.deck.name + '」');
      closeWizard();
      openSettings('data');
    }
  }

  function renderResult() {
    const r = W.result; if (!r) return;
    const st = r.stats || {};
    const ty = Object.entries(st.byTy || {}).map(([k, v]) => ({ mc: '选择题', nm: '名解', fill: '填空', essay: '论述', qa: '小问答', pt: '速判' }[k] || k) + ' ' + v).join(' / ');
    $('#wizResult').innerHTML = `
      <div class="t">生成结果</div>
      <div class="small" style="line-height:1.9">
        题库：<b>${esc(r.deck.name)}</b><br>
        题目：<b>${r.deck.cards.length}</b> 张　${ty ? '（' + ty + '）' : ''}<br>
        分块：${r.chunks} 块　失败：<b style="color:${r.failures && r.failures.length ? 'var(--bad)' : 'inherit'}">${(r.failures || []).length}</b> 块
        ${r.warnings && r.warnings.length ? '<br><span style="color:var(--warn)">' + esc(r.warnings.slice(0, 3).join('；')) + '</span>' : ''}
        ${r.errors && r.errors.length ? '<br><span style="color:var(--bad)">' + esc(r.errors.slice(0, 3).join('；')) + '</span>' : ''}
        ${r.cancelled ? '<br><span style="color:var(--warn)">已中断，下面是中断前生成的部分</span>' : ''}
      </div>`;
    const prev = r.deck.cards.slice(0, 3).map(c => `
      <div class="preview" style="margin-bottom:8px">
        <div class="q"><span class="tag">${esc(c.d || '')}</span>${esc(c.q)}</div>
        <div class="a">${esc(String(c.a == null ? '' : (typeof c.a === 'number' ? 'ABCD'[c.a] + '. ' + (c.o || [])[c.a] : c.a)).slice(0, 220))}</div>
      </div>`).join('');
    $('#wizPreview').innerHTML = prev || '<div class="note plain">没有可预览的题</div>';
  }

  /* 提示词由主进程用同一份格式规范生成，避免前后端两套模板不一致 */
  async function promptFromMain(subject, text) {
    const types = $$('#wizTypes input:checked').length ? $$('#wizTypes input:checked').map(x => x.value) : ['essay', 'nm', 'fill', 'qa'];
    const r = await H.buildPrompt({
      subject: subject || '复习资料',
      types,
      materialText: String(text || '').slice(0, 12000)
    });
    if (!r || !r.ok) { toast('生成提示词失败'); return ''; }
    return r.prompt;
  }

  /* ---------- 更新 ---------- */
  async function checkUpdate(manual) {
    const r = await H.checkUpdate();
    const s = (r && r.state) || {};
    applyUpdate(s);
    if (manual) {
      if (s.status === 'none') toast('已经是最新版 v' + (INFO ? INFO.version : ''));
      else if (s.status === 'dev') toast('开发模式不检查更新');
      else if (s.status === 'error') toast('检查失败：' + s.error);
      else if (s.status === 'available') toast('发现新版本 v' + s.version);
    }
  }

  async function doDownload() {
    const r = await H.downloadUpdate();
    applyUpdate((r && r.state) || {});
  }

  function applyUpdate(s) {
    UPD = Object.assign(UPD, s || {});
    const dot = $('#dbUpDot');
    if (dot) dot.classList.toggle('on', UPD.status === 'available' || UPD.status === 'downloaded');
    const up = $('#upbar');
    if (up) {
      if (UPD.status === 'available') {
        up.classList.add('show');
        $('#upText').innerHTML = `发现新版本 <b>v${esc(UPD.version)}</b>　当前 v${esc((INFO && INFO.version) || '')}`;
        $('#upGo').disabled = false;
        $('#upGo').textContent = '下载并安装';
      } else if (UPD.status === 'downloaded') {
        up.classList.add('show');
        $('#upText').innerHTML = `新版本 <b>v${esc(UPD.version)}</b> 已下载，点右边启动安装向导（软件会先退出）`;
        $('#upGo').disabled = false;
        $('#upGo').textContent = '打开安装向导';
      } else if (UPD.status === 'downloading') {
        up.classList.add('show');
        $('#upText').innerHTML = `正在下载 v${esc(UPD.version)}… <b>${UPD.percent || 0}%</b>`;
        $('#upGo').disabled = true;
        $('#upGo').textContent = '下载中…';
      } else if (UPD.status === 'installing') {
        up.classList.add('show');
        $('#upText').innerHTML = '正在启动安装程序，软件马上退出…';
        $('#upGo').disabled = true;
        $('#upGo').textContent = '正在启动…';
      } else if (UPD.status === 'error') {
        if (UPD.version) {
          up.classList.add('show');
          $('#upText').innerHTML = '下载没成功：' + esc(UPD.error || '网络问题');
          $('#upGo').disabled = false;
          $('#upGo').textContent = '重试下载';
        } else {
          up.classList.remove('show');
        }
      } else if (UPD.status === 'none' || UPD.status === 'skipped') {
        up.classList.remove('show');
      }
    }
    renderUpdateBox();
  }

  function renderUpdateBox() {
    const box = $('#upBox'); if (!box) return;
    const map = {
      idle: ['plain', '还没检查过'],
      checking: ['plain', '正在检查…'],
      none: ['ok', '已经是最新版'],
      available: ['ok', '发现新版本 v' + UPD.version + '，可以下载'],
      downloading: ['plain', '正在下载 ' + (UPD.percent || 0) + '%'],
      downloaded: ['ok', 'v' + UPD.version + ' 已下载，点下面的按钮启动安装向导（软件会先退出，装完可以勾选直接打开）'],
      installing: ['plain', '正在启动安装程序…'],
      error: ['bad', UPD.error || '检查失败'],
      dev: ['plain', '开发模式下不检查更新'],
      skipped: ['plain', '已忽略 v' + UPD.version]
    };
    const [cls, text] = map[UPD.status] || ['plain', ''];
    box.innerHTML = `<div class="note ${cls}">${esc(text)}</div>` +
      (UPD.status === 'downloaded' ? '<div class="btns"><button id="btInstall" class="btn-primary">启动安装向导</button></div>' : '') +
      (UPD.status === 'error' && UPD.version ? '<div class="btns"><button id="btRetry" class="btn-primary">重试下载</button><button id="btGoPage" class="btn-line">手动下载</button></div>' : '') +
      (UPD.status === 'available' ? '<div class="btns"><button id="btDl" class="btn-primary">下载更新</button></div>' : '') +
      (UPD.status === 'downloading' ? `<div class="prog"><i style="width:${UPD.percent || 0}%"></i></div>` : '');
    const b1 = $('#btInstall');
    if (b1) b1.onclick = async () => {
      b1.disabled = true; b1.textContent = '正在启动…';
      const r = await H.installUpdate();
      if (r && r.ok === false) {
        b1.disabled = false; b1.textContent = '启动安装向导';
        toast(r.error || '启动安装程序失败');
      }
    };
    const b2 = $('#btDl'); if (b2) b2.onclick = doDownload;
    // 下载/校验失败后给条退路：网络抖动重试一次，实在不行去 Release 页手动下
    const b3 = $('#btRetry'); if (b3) b3.onclick = doDownload;
    const b4 = $('#btGoPage'); if (b4) b4.onclick = () => H.openRelease(UPD.pageUrl || '');
  }

  function refreshUpdate() { renderValues(); renderUpdateBox(); }

  /* ---------- 启动 ---------- */
  async function boot() {
    INFO = await H.appInfo();
    if (INFO && INFO.settings) S = INFO.settings;
    mountBar();
    mountSettings();
    APP.applySettings(S);
    // 换数据目录会重启；主进程把「回来时开哪一页」带过来了，别让用户自己再找一遍
    if (INFO && INFO.reopenTab) openSettings(INFO.reopenTab);
    // 上次存的缩放要在首屏就生效，否则每次启动都得再拖一次滑块
    syncZoom(S);

    // 题库：内置随包走，用户导入的从文件读
    await reloadDecks();
    await refreshDecks();

    // 首页按钮
    if (S.types && S.types.ptEnabled === false) {
      const b = $('#rushPt'); if (b) b.style.display = 'none';
    }
    if (S.types && S.types.defaultTy && !APP.CFG.ty) {
      APP.CFG.ty = S.types.defaultTy;
      APP.ST.cfg.ty = S.types.defaultTy;
    }

    H.on('update:status', s => applyUpdate(s));
    H.on('import:progress', p => {
      if (!W.busy) return;
      const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
      const bar = $('#wizProg'); if (bar) bar.style.width = pct + '%';
      const st = $('#wizStat'); if (st) st.textContent = `已处理 ${p.done}/${p.total} 块 · 已生成 ${p.cards || 0} 题`;
      const log = $('#wizLog');
      if (log && p.message) {
        W.logs.push(p.message);
        if (W.logs.length > 300) W.logs.shift();
        log.innerHTML = W.logs.map(x => esc(x)).join('<br>');
        log.scrollTop = log.scrollHeight;
      }
    });
    // 首页切「冲刺/长期」时同步进设置，避免下次去设置页看到的是旧值
    document.addEventListener('click', e => {
      const b = e.target && e.target.closest ? e.target.closest('.chip[data-mode]') : null;
      if (b && b.dataset.mode) H.saveSettings({ study: { mode: b.dataset.mode } }).catch(() => {});
    }, true);

    H.on('menu:settings', () => openSettings(lastTab));
    H.on('menu:import-deck', () => pickJson());
    H.on('menu:import-material', () => openWizard());
    H.on('menu:check-update', () => checkUpdate(true));
    H.on('menu:about', () => openSettings('about'));

    const st = await H.updateState();
    if (st && st.state) applyUpdate(st.state);

    window.__READY = true;                 // 冒烟测试用：外壳装好了
    window.__DESKTOP_UI = { openSettings, closeSettings, openWizard, closeWizard, openPromptModal, refreshDecks, W, getS: () => S };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
