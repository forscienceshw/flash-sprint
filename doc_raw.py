import re, sys

CTRL = {
    0x07: '\n', 0x0b: '\n', 0x0c: '\n', 0x0d: '\n', 0x0e: '\n',
    0x13: '', 0x14: '', 0x15: '', 0x01: '', 0x02: '', 0x08: '',
    0x03: '', 0x05: '', 0x06: '', 0x11: '', 0x12: '', 0x16: '',
    0x1e: '', 0x1f: '', 0x0a: '\n', 0x09: '\t',
}

def extract(path):
    d = open(path, 'rb').read()
    s = d.decode('utf-16-le', errors='ignore')
    out = []
    for ch in s:
        o = ord(ch)
        if o in CTRL:
            out.append(CTRL[o])
        elif o < 0x20:
            out.append('')
        elif o == 0xfffd:
            out.append('')
        else:
            out.append(ch)
    text = ''.join(out)
    # collapse blank-ish lines
    lines = []
    for line in text.split('\n'):
        line = re.sub(r'\s+', ' ', line).strip()
        if line:
            lines.append(line)
    # remove duplicates that appear consecutively (unicode dupes)
    ded = []
    prev_seen = set()
    for l in lines:
        if l in prev_seen:
            continue
        ded.append(l)
    return '\n'.join(ded)

for p in sys.argv[1:]:
    print('=' * 70)
    print('FILE:', p)
    print('=' * 70)
    print(extract(p))
