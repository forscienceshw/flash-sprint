# -*- coding: utf-8 -*-
"""把题库 JSON 渲染成分章的 Markdown 背诵手册（供 md2html.py 转 HTML 打印）"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def load(fn):
    d = json.load(open(os.path.join(HERE, fn), encoding='utf-8'))
    return d['name'], d['cards']


def split_answer(a):
    """答案里的 ①②③ 拆成要点行；其余按换行拆"""
    lines = [x.strip() for x in a.split('\n') if x.strip()]
    out = []
    for ln in lines:
        # 一段里含多个 ①②③ 的再切开
        parts = re.split(r'(?=[①②③④⑤⑥⑦⑧⑨⑩])', ln)
        parts = [p.strip() for p in parts if p.strip()]
        out.extend(parts if len(parts) > 1 else [ln])
    return out


def render(name, cards, intro):
    md = ['# %s · 一夜通关手册' % name, '', intro, '', '---', '']
    # 按章节分组，保持原始顺序
    chs, idx = [], {}
    for c in cards:
        if c.get('ty') == 'pt':
            continue          # 要点速判是速刷用的，不进手册（手册按原题顺序整段看）
        ch = (c.get('d') or '综合').strip()
        if ch not in idx:
            idx[ch] = len(chs); chs.append([])
        chs[idx[ch]].append(c)

    for ch in chs:
        title = ch[0].get('d') or '综合'
        md.append('## %s（%d 条）' % (title, len(ch)))
        md.append('')
        for c in ch:
            q = (c.get('q') or '').strip()
            md.append('### %s' % q)
            md.append('')
            if c.get('t') in ('choice', 'mc') and c.get('o'):
                for j, o in enumerate(c['o']):
                    mark = ' **【正确】**' if j == c.get('a') else ''
                    md.append('- %s. %s%s' % ('ABCDE'[j], o, mark))
                md.append('')
            if c.get('t') in ('choice', 'mc'):
                ai = c.get('a')
                txt = c['o'][ai] if isinstance(ai, int) and c.get('o') and ai < len(c['o']) else str(ai)
                md.append('**正确答案：%s. %s**'
                          % ('ABCDE'[ai] if isinstance(ai, int) and ai < 5 else '?', txt))
                md.append('')
                if (c.get('tip') or '').strip():
                    md.append('> 一句话抓手：%s' % c['tip'].strip())
                    md.append('')
                exp = (c.get('exp') or '').strip()
                if exp:
                    md.append('<div class="exp">')
                    for t, b in re.findall(r'【([^】]+)】([^【]*)', exp):
                        md.append('**【%s】**' % t)
                        md.append('')
                        md.append(b.strip())
                        md.append('')
                    md.append('</div>')
                    md.append('')
                continue
            a = (c.get('a') or '')
            a = a.strip() if isinstance(a, str) else str(a)
            body = []
            for ln in split_answer(a):
                ln = re.sub(r'^[·•]\s*', '', ln)
                if re.match(r'^[①②③④⑤⑥⑦⑧⑨⑩]', ln):
                    body.append('- **%s**' % ln)
                elif ln.startswith('- '):          # 答案里原本就是子项，缩进成二级，避免 "- - "
                    body.append('    - %s' % ln[2:].strip())
                else:
                    body.append('- %s' % ln)
            md.extend(body)
            md.append('')
            if (c.get('tip') or '').strip():
                md.append('> 考场提示：%s' % c['tip'].strip())
                md.append('')
    return '\n'.join(md)


INTRO_NK = """> 来源：2026 年湖师大见习内科学期末 A/B 卷真题 + 官方标准答案 + 内科学复习资料。
> 答案文字尽量保留**标准答案原句**，带「（1分）」的即踩分点；名解按原文背即可满分。
> 建议用法：先在闪卡里过一遍 → 卡住的点回这里看完整表述 → 考前 1 小时只看「考场提示」和高亮数字。"""

INTRO_EK = """> 来源：2026 年湖师大见习儿科学期末试卷 + 复习资料 + 期末考核心考点背诵手册（教材第 10 版）。
> 儿科最大的特点是**数字多**（月龄、体重、补液量、浓度），所有数字都用加粗标出，务必背准。
> 建议用法：先在闪卡里过一遍 → 卡住的点回这里看完整表述 → 考前 1 小时只看「考场提示」。"""

INTRO_SJ = """> 来源：2026 年湖师大见习神经内科学 3 套期末真题 + 官方标准答案与评分细则 + 神经病学复习资料 50 题。
> 收录范围：**140 道选择题**（含真题单选与练习，多选题已改写成单选以便速刷）、12 个名词解释、10 组填空、20 道论述与病例分析。
> 建议用法：先用 App 的「选择题速刷」把 140 道原题刷到全对 → 再只背「名词解释」和「论述/简答」两类 → 最后扫填空。
> 每道选择题都配了**三段式详细讲解**：【概念】（这个综合征/体征到底是什么，答题前就能看，不泄露答案）→【为什么选它】（识别线索与机制）→【其他选项】（每个干扰项是什么、为什么不成立）。App 里速刷时答完立刻弹出；网页上按 H 键可在答题前先看概念段。"""

for fn, out, intro in [
    ('题库-内科学.json', '内科一夜通关.md', INTRO_NK),
    ('题库-儿科学.json', '儿科一夜通关.md', INTRO_EK),
    ('题库-神经病学.json', '神经内科一夜通关.md', INTRO_SJ),
]:
    name, cards = load(fn)
    md = render(name, cards, intro)
    open(os.path.join(HERE, out), 'w', encoding='utf-8').write(md)
    print('OK', out, len(md), '字,', len(cards), '条')
