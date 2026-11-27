# -*- coding: utf-8 -*-
"""把题库 JSON 注入 app.template.html，生成单文件 闪卡冲刺.html

题库源：data/decks/题库-*.json（五科），产物写到 generated/site/。
这些 JSON 已经是「展开 + 长题分册 + 要点速判」后的最终形态，卡 ID 稳定，
所以每次都原样注入 —— 改了模板也不会让用户的复习进度失效。

桌面版用同一个模板，由 desktop/scripts/build-renderer.js 生成，
区别只是题库走 renderer/decks/*.json 外部文件（便于用户导入新题库）。
"""
import json, os, io

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DECK_DIR = os.path.join(ROOT, 'data', 'decks')
OUT_DIR = os.path.join(ROOT, 'generated', 'site')
ORDER = [u'外科学', u'妇产科学', u'内科学', u'儿科学', u'神经病学']


def load_deck(name):
    p = os.path.join(DECK_DIR, u'题库-%s.json' % name)
    if not os.path.exists(p):
        raise SystemExit(u'缺少题库文件：%s（题库应放在 data/decks/）' % p)
    d = json.load(io.open(p, encoding='utf-8'))
    cards, ids = [], set()
    for c in (d.get('cards') or []):
        if not isinstance(c, dict) or not c.get('q'):
            continue
        cid = c.get('id')
        if cid and cid in ids:          # ID 撞车会让两张卡共用进度，直接报错，不静默
            raise SystemExit(u'题库 %s 里 ID 重复：%s' % (name, cid))
        if cid:
            ids.add(cid)
        cards.append(c)
    return {u'name': d.get('name') or name, u'cards': cards}


decks = []
for _n in ORDER:
    _d = load_deck(_n)
    decks.append(_d)
    ty = {}
    for c in _d['cards']:
        t = c.get('ty') or ('mc' if c.get('t') == 'choice' else 'qa')
        ty[t] = ty.get(t, 0) + 1
    print(u'  %-6s %4d 张  %s' % (_d['name'], len(_d['cards']),
                                  u' / '.join(u'%s %d' % (k, v) for k, v in sorted(ty.items()))))

payload = {"decks": decks}

tpl = io.open(os.path.join(HERE, 'app.template.html'), encoding='utf-8').read()
if '__DECKS__' not in tpl:
    raise SystemExit(u'模板里找不到 __DECKS__ 占位符，可能被改坏了')
js = json.dumps(payload, ensure_ascii=False).replace('</', '<\\/')
out = tpl.replace('__DECKS__', js)
# 网页版是单文件，桌面外壳的占位符要清掉（桌面版由 build-renderer.js 填）
out = out.replace('<!--DESKTOP_ASSETS-->', '').replace('<!--DESKTOP_SCRIPT-->', '')

p = os.path.join(OUT_DIR, u'闪卡冲刺.html')
if not os.path.isdir(OUT_DIR):
    os.makedirs(OUT_DIR)
io.open(p, 'w', encoding='utf-8').write(out)

print(u' / '.join(u'%s %d 张' % (d['name'], len(d['cards'])) for d in decks)
      + u' = 共 %d 张' % sum(len(d['cards']) for d in decks))
print(u'生成:', p, os.path.getsize(p) // 1024, u'KB')
