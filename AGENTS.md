# 项目约定（agent 必读）

本文件是这个项目的**产物归属契约**。每次进入本项目先读这一节，再动手。

## 目录职责

本项目的实际分层（2026-11-27 整理）：

| 目录 | 放什么 | 能不能删 |
|---|---|---|
| `src/` | 网页版源码：`app.template.html`、`build.py`、`domtest.js`、`repro.js` | 不能 |
| `src/legacy/` | 当初整理题库的一次性脚本（cards*.py、extract.py 等），备查 | 不能（历史依据） |
| `desktop/` | 桌面外壳源码：Electron 主进程、渲染层外壳、构建/打包/发布脚本、测试 | 不能 |
| `data/decks/` | 五科题库源 JSON，网页版与桌面版共同的上游 | 不能删，只读 |
| `generated/site/` | 网页版产物 `闪卡冲刺.html` 与背诵手册 | 可以删，`python src/build.py` 重得 |
| `generated/portable/` | 免安装绿色版（某次构建的快照），双击即用 | 可以删，重新打包后刷新 |
| `generated/release/` | 发布件：安装包、`latest.yml`、`version.json` | 可以删，`npm run dist` 重得 |
| `generated/shots/` | 界面截图（验收留档） | 可以删 |
| `_scratch/` | 一次性实验脚本、临时验证 | 可以整目录删，不做保留 |
| `docs/` | 给人看的说明（若新增） | 不能删 |
| `.workbuddy/` | 助手的工作记录，**不是软件组成部分**，已 gitignore | 不建议删 |

根目录**只放**说明类文件（README / RELEASE_NOTES / AGENTS / FEATURES / LICENSE / aoci.txt），
不放任何产物、截图、题库 JSON 或临时脚本。

**构建命令**（路径已随整理变更）：

```bash
python src/build.py                          # → generated/site/闪卡冲刺.html
node desktop/scripts/build-renderer.js       # src/app.template.html + data/decks → desktop/renderer/
node src/domtest.js                          # 网页逻辑测试
node desktop/test/run.js                     # 主进程测试
```

## 三条硬规则

1. **改文件，不要另存为。**
   需要改逻辑就直接改原文件。禁止产生 `cards2.py`、`cards3.py`、`handler_new.py`、`utils_v2.py` 这类副本。
   想保留旧方案请用 git 分支，不要在文件系统里叠罗汉。

2. **产物一律进 `generated/`。**
   不要往项目根写 `out_*.txt`、`dump.html`、`result.csv`、截图、日志。
   路径带日期：`generated/2026-11-22/xxx.png`。

3. **临时脚本进 `_scratch/`，任务结束就删。**
   调试脚本、一次性验证、试探性代码，全部丢这里，文件名允许随意起。
   交付前清空这个目录。

## 命名禁令

项目根目录**不得出现**符合以下模式的文件：

```
_dbg*  _tmp*  _fix*  _check*  _probe*  _scratch*
out_*.txt   dump*.txt   tmp_*
*.bak  *.tmp  *.orig  *.swp
*副本*  *拷贝*  未命名*
```

## 交付前自检

```bash
python D:/program/WorkBuddyData/workbuddy_data/tools/housekeeper/guard.py .
```

报错就按提示整改；只有全部通过才算完成。

## 依赖目录

`node_modules/`、`.venv/`、`__pycache__/` 一律不提交、不备份，随时可重建。
删之前先确认 `package.json` / `requirements.txt` 是完整的。
