import re, sys, html, os

def inline(t):
    t = html.escape(t, quote=False)
    t = re.sub(r'`([^`]+)`', r'<code>\1</code>', t)
    t = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', t)
    t = re.sub(r'(?<!\*)\*([^*]+)\*(?!\*)', r'<em>\1</em>', t)
    t = re.sub(r'~~([^~]+)~~', r'<del>\1</del>', t)
    return t

def table_row(line):
    cells = [c.strip() for c in line.strip().strip('|').split('|')]
    return cells

def convert(md):
    lines = md.split('\n')
    out = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        s = line.strip()

        # table
        if s.startswith('|') and i + 1 < n and re.match(r'^\|[\s:\-\|]+\|$', lines[i + 1].strip()):
            header = table_row(s)
            i += 2
            rows = []
            while i < n and lines[i].strip().startswith('|'):
                rows.append(table_row(lines[i].strip()))
                i += 1
            th = ''.join('<th>' + inline(c) + '</th>' for c in header)
            tb = ''
            for r in rows:
                tds = ''.join('<td>' + inline(c) + '</td>' for c in r)
                tb += '<tr>' + tds + '</tr>'
            out.append('<table><thead><tr>' + th + '</tr></thead><tbody>' + tb + '</tbody></table>')
            continue

        # heading
        m = re.match(r'^(#{1,6})\s+(.*)$', s)
        if m:
            lvl = len(m.group(1))
            out.append('<h%d>%s</h%d>' % (lvl, inline(m.group(2)), lvl))
            i += 1
            continue

        # hr
        if re.match(r'^(-{3,}|\*{3,})$', s):
            out.append('<hr>')
            i += 1
            continue

        # blockquote
        if s.startswith('>'):
            buf = []
            while i < n and lines[i].strip().startswith('>'):
                buf.append(re.sub(r'^\s*>\s?', '', lines[i]))
                i += 1
            out.append('<blockquote>' + inline('\n'.join(buf)).replace('\n', '<br>') + '</blockquote>')
            continue

        # list
        if re.match(r'^([-*+]|\d+\.)\s+', s):
            ordered = bool(re.match(r'^\d+\.\s+', s))
            items = []
            while i < n:
                cur = lines[i].strip()
                mm = re.match(r'^([-*+]|\d+\.)\s+(.*)$', cur)
                if not mm:
                    if cur == '' and i + 1 < n and re.match(r'^([-*+]|\d+\.)\s+', lines[i + 1].strip()):
                        i += 1
                        continue
                    break
                items.append(mm.group(2))
                i += 1
            tag = 'ol' if ordered else 'ul'
            lis = ''.join('<li>' + inline(it) + '</li>' for it in items)
            out.append('<%s>%s</%s>' % (tag, lis, tag))
            continue

        if s == '':
            i += 1
            continue

        # paragraph
        buf = []
        while i < n:
            cur = lines[i].strip()
            if cur == '' or re.match(r'^(#{1,6})\s', cur) or cur.startswith('|') or cur.startswith('>') \
               or re.match(r'^([-*+]|\d+\.)\s+', cur) or re.match(r'^(-{3,}|\*{3,})$', cur):
                break
            buf.append(cur)
            i += 1
        if buf:
            out.append('<p>' + inline(' '.join(buf)).replace('\n', ' ') + '</p>')
    return '\n'.join(out)

CSS = """
:root{--bg:#ffffff;--fg:#1f2328;--muted:#57606a;--accent:#1a5fb4;--border:#d8dee4;--soft:#f6f8fa;--hl:#fff8c5;}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1000px;padding:32px 28px 80px;background:var(--bg);color:var(--fg);
 font-family:"Microsoft YaHei","PingFang SC","Hiragino Sans GB","Source Han Sans SC",system-ui,-apple-system,Segoe UI,sans-serif;
 font-size:15.5px;line-height:1.75;}
h1{font-size:27px;border-bottom:3px solid var(--accent);padding-bottom:10px;margin:0 0 20px;color:#0d2d5e;}
h2{font-size:21px;margin:34px 0 14px;padding:8px 12px;background:linear-gradient(90deg,#eaf2fd,transparent);
 border-left:5px solid var(--accent);color:#0d2d5e;border-radius:0 4px 4px 0;}
h3{font-size:17.5px;margin:24px 0 10px;color:#1a5fb4;border-bottom:1px dashed var(--border);padding-bottom:4px;}
h4{font-size:16px;margin:18px 0 8px;color:#333;}
p{margin:9px 0;}
strong{color:#b03030;font-weight:700;}
em{color:var(--muted);}
code{background:var(--soft);padding:1px 5px;border-radius:4px;font-size:14px;
 font-family:"Cascadia Mono",Consolas,monospace;}
table{border-collapse:collapse;width:100%;margin:14px 0;font-size:14.5px;}
th,td{border:1px solid var(--border);padding:7px 9px;text-align:left;vertical-align:top;}
th{background:#eef4fc;font-weight:700;color:#0d2d5e;}
tbody tr:nth-child(even){background:#fbfcfe;}
ul,ol{margin:9px 0 9px 22px;padding:0;}
li{margin:4px 0;}
blockquote{margin:12px 0;padding:10px 14px;background:var(--hl);border-left:4px solid #e3b341;border-radius:0 4px 4px 0;}
hr{border:none;border-top:1px solid var(--border);margin:26px 0;}
@media print{
 body{max-width:none;padding:0;font-size:11.5pt;line-height:1.55;}
 h2{page-break-after:avoid;} table{page-break-inside:avoid;} tr{page-break-inside:avoid;}
 blockquote{page-break-inside:avoid;}
}
"""

def build(md_path, title):
    md = open(md_path, encoding='utf-8').read()
    body = convert(md)
    return ('<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>%s</title><style>%s</style></head><body>%s</body></html>'
            % (html.escape(title), CSS, body))

for src, dst, title in [
    ('外科一夜通关.md', '外科一夜通关.html', '外科学 · 一夜通关手册'),
    ('妇产科一夜通关.md', '妇产科一夜通关.html', '妇产科学 · 一夜通关手册'),
    ('内科一夜通关.md', '内科一夜通关.html', '内科学 · 一夜通关手册'),
    ('儿科一夜通关.md', '儿科一夜通关.html', '儿科学 · 一夜通关手册'),
    ('神经内科一夜通关.md', '神经内科一夜通关.html', '神经病学 · 一夜通关手册'),
]:
    open(dst, 'w', encoding='utf-8').write(build(src, title))
    print('OK', dst, os.path.getsize(dst))
