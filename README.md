# 闪卡冲刺

医学考点闪卡：间隔重复 + 论述要点速判 + 复习资料一键生成题库。
Windows 桌面版（Electron），也可以直接用单文件网页版。

## 本地文件夹怎么分

一个仓库里同时装着「源码」「已经能跑的软件」「发给 GitHub 的安装包」，很容易找混。
按用途分四层，**根目录只放说明文档，其他一律进目录**：

| 位置 | 是什么 | 怎么用 |
|---|---|---|
| `generated/portable/闪卡冲刺-1.0.0/` | **打包好的绿色版**，不安装直接跑 | 双击里面的 `闪卡冲刺.exe` |
| `generated/release/FlashSprint-Setup-1.0.0.exe` | **安装包**，就是 GitHub Release 上那个 | 双击安装，会建桌面和开始菜单快捷方式 |
| `generated/release/latest.yml`、`version.json` | 跟安装包一起上传的更新元数据 | 不用手动碰 |
| `generated/release/win-unpacked/` | 打包时解出来的中间目录，内容与便携版相同 | 可忽略；系统扫描占用时删不掉，下次打包会覆盖 |
| `generated/site/闪卡冲刺.html` | 网页版成品，单文件、题库已内嵌 | 双击用浏览器打开 |
| `generated/shots/` | 各界面截图，验收时看的 | 看 |
| `src/` | 网页版源码：模板、生成脚本、测试 | 改完跑 `python src/build.py` |
| `src/legacy/` | 当初整理题库的一次性脚本，留作备查 | 日常不用 |
| `desktop/` | 桌面外壳源码：主进程、设置面板、打包与发布脚本 | 见「从源码构建」 |
| `data/decks/` | 五科题库的源 JSON，网页版和桌面版都从这里生成 | 改完要重跑构建 |
| `_scratch/` | 临时脚本与试验，随时可清空 | 可忽略 |
| `.workbuddy/` | 助手的工作记录（不是软件的一部分，已 gitignore） | 可忽略 |

一句话记法：**`data` 是原料，`src` / `desktop` 是做法，`generated` 是成品。**

> `generated/` 与 `_scratch/` 只在本地存在（已 gitignore），仓库里只有源码、数据和文档；
> 想要现成的安装包请直接去 Releases 下载。

## 它解决什么问题

考前一夜，重点太多、时间太少。传统的"看一遍"没有提取练习，看完就忘；
Anki 类工具又要求你自己把资料拆成卡片，光录入就能耗掉两小时。

这个工具做三件事：

1. **背**：按间隔重复一张一张弹卡，答"不会 / 模糊 / 会了"，会了就少来、不会就反复来。
2. **查漏**：把论述题的每个得分点变成四选一（要点速判），半分钟扫完一章，专治"以为会了"。
3. **录入**：把老师给的 docx / pdf 拖进来，调用大模型整理成题库；没有 API Key 也能用网页版模型生成。

## 下载安装

到 [Releases](https://github.com/forscienceshw/flash-sprint/releases) 下载最新的
`FlashSprint-Setup-x.y.z.exe`，双击安装。支持自选安装目录、桌面快捷方式。

- 系统要求：Windows 10 / 11（x64）
- 安装包未做代码签名，首次运行 SmartScreen 可能提示"未知发布者"，点"更多信息 → 仍要运行"
- 卸载不会删除你的题库与复习进度（数据在 `%APPDATA%\闪卡冲刺`）

## 内置题库

五科，共 1387 张，全部来自本校期末复习资料与真题：

| 科目 | 张数 | 说明 |
|---|---|---|
| 外科学 | 376 | 含 74 道论述、261 道要点速判 |
| 妇产科学 | 167 | 含 55 道论述 |
| 内科学 | 313 | 含老师划重点（名解/简答/病例） |
| 儿科学 | 244 | 含填空与名解 |
| 神经病学 | 287 | 140 道选择题 + 30 道论述 |

## 用自己的资料生成题库

### 有 API Key（推荐）

设置 → 大模型：填服务商、baseURL、模型、API Key。内置 DeepSeek / OpenAI / Moonshot /
智谱 / 通义 的预设，任何 OpenAI 兼容接口都能用。

然后顶栏「导入 → 用复习资料生成题库」：拖入 docx/pdf/txt/md → 选题型 → 开始生成。
资料会在本地被切成 4000 字左右的块，逐块发给模型，最后合并去重、校验后入库。

生成规则写死在提示词里：只从资料出题、一题一个考点、答案用 ①②③ 分点、
长答案最多拆两册、保留数字与分期的精度、选择题干扰项必须是同章节真实概念。

### 没有 API Key

顶栏「导入 → 生成推荐提示词」，复制那段文字，粘到 DeepSeek / 豆包 / Kimi / ChatGPT
的网页版，把资料贴在「【资料原文】」后面。它回的 JSON 存成 `.json`，再用
「导入 → 导入 JSON 题库」读进来。

提示词里已经写好了题库格式，所以网页版模型吐出来的东西能直接用。

## 设置项

| 页 | 能调什么 |
|---|---|
| 外观 | 主题（跟随系统/浅/深）、界面缩放、内容宽度、圆角、动画 |
| 学习 | 冲刺/长期模式、每批新卡上限、点几次算掌握、四组间隔序列 |
| 题型 | 首页默认题型、是否显示要点速判 |
| 题库与数据 | 题库目录（可换到别的盘/网盘，切换时自动复制）、题库列表（导出/删除）、打开数据目录、进度导入导出、清空进度 |
| 大模型 | 服务商、baseURL、模型、API Key、温度、输出上限、每块字数、并发、超时、测试连接 |
| 更新 | 自动检查、稳定/Beta 通道、手动检查、下载进度、重启安装 |
| 关于 | 版本、Electron/Chromium 版本、数据与日志目录、项目主页 |

所有设置即时生效、自动保存，存在 `%APPDATA%\闪卡冲刺\settings.json`。

## 自动更新

应用直接查 GitHub Releases API（`api.github.com`）拿版本与安装包，不依赖 `github.com`
的下载地址 —— 后者在部分网络下连不上，而 API 通常可用：

- 默认启动后 8 秒检查一次，之后每 6 小时一次（可关）
- 发现新版本时首页顶部出现提示条，也可以菜单「帮助 → 检查更新」
- 下载走 `api.github.com` 的资产接口，边下边算 sha256，和 Release 记录的摘要不一致就删掉重来
- 下完点按钮打开安装向导（程序自己退出，装完再打开），用户数据与题库都保留
- 更新出问题时可以跑 `闪卡冲刺.exe --check-update --download`，它会把检查结果和下载校验打印出来

## 隐私

- 题库、进度、设置全部存在本机，不上传
- API Key 用系统凭据加密（Electron `safeStorage`）后落盘，界面只显示掩码
- 只有你主动点「开始生成」时，资料分块才会发给你自己配置的模型服务
- 除更新检查（访问 GitHub API）外，应用不发起任何网络请求

## 从源码构建

```bash
# 网页版（单文件，题库内嵌）→ generated/site/闪卡冲刺.html
python src/build.py

# 桌面版
cd desktop
npm install
node scripts/build-renderer.js   # src/app.template.html + data/decks → renderer/
npm start                        # 开发运行

# 测试
node ../src/domtest.js           # 网页逻辑 66 项
npm test                         # 主进程 39 项
npx electron . --smoke --disable-gpu --no-sandbox   # 真窗口冒烟

# 打包安装包（→ generated/release）
npm run dist
```

## 技术说明

- UI 是一份模板 `src/app.template.html`，网页版与桌面版共用；桌面版只是把题库外置成文件、
  追加一层 `desktop-ui.js`（设置面板 / 导入向导 / 更新提示）
- 渲染层不碰 Node：`contextIsolation` 开启、`nodeIntegration` 关闭，能力全在 preload 白名单里
- 资料解析：docx 用 mammoth、pdf 用 pdf-parse、旧 doc 按 UTF-16 扫中文、txt 支持 GBK 兜底
- 题库格式与校验规则集中在 `desktop/electron/prompt.js` 与 `decks.js`

## 许可

MIT
