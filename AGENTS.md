# 项目约定（agent 必读）

本文件是这个项目的**产物归属契约**。每次进入本项目先读这一节，再动手。

## 目录职责

| 目录 | 放什么 | 能不能删 |
|---|---|---|
| 现有源码目录（`src/` `app/` 等） | 会被 import 或执行的代码 | 不能 |
| `generated/` | 所有生成物：构建产物、导出文件、截图、中间 JSON、报告 | 可以整目录删，重跑即得 |
| `_scratch/` | 一次性实验脚本、临时验证 | 可以整目录删，不做保留 |
| `data/` | 输入数据、模型权重、原始素材 | 不能删，只读 |
| `docs/` | 给人看的说明 | 不能删 |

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
