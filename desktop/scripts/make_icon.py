# -*- coding: utf-8 -*-
"""生成应用图标（纯标准库，不依赖 Pillow）。
画一个蓝色圆角底 + 白色闪卡 + 三条要点线 + 绿色对勾，输出多尺寸 .ico。"""
import struct, os, math, zlib, binascii

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build', 'icon.ico')
BLUE = (47, 111, 237)
BLUE_D = (32, 82, 190)
WHITE = (255, 255, 255)
GREEN = (23, 168, 116)
CARD = (246, 249, 255)


def canvas(n):
    return [[(0, 0, 0, 0) for _ in range(n)] for _ in range(n)]


def put(px, x, y, c):
    if 0 <= x < len(px) and 0 <= y < len(px):
        if len(c) == 3:
            c = (c[0], c[1], c[2], 255)
        a = c[3] / 255.0
        if a >= 1:
            px[y][x] = c
        elif a > 0:
            b = px[y][x]
            px[y][x] = (int(c[0] * a + b[0] * (1 - a)), int(c[1] * a + b[1] * (1 - a)),
                        int(c[2] * a + b[2] * (1 - a)), max(b[3], c[3]))


def rrect(px, x0, y0, x1, y1, r, c):
    for y in range(int(y0), int(y1)):
        for x in range(int(x0), int(x1)):
            dx = max(x0 + r - x, 0, x - (x1 - r - 1))
            dy = max(y0 + r - y, 0, y - (y1 - r - 1))
            if dx * dx + dy * dy <= r * r:
                put(px, x, y, c)


def line(px, x0, y0, x1, y1, w, c):
    steps = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
    for i in range(steps + 1):
        t = i / steps
        cx = x0 + (x1 - x0) * t
        cy = y0 + (y1 - y0) * t
        for dy in range(-w // 2, w // 2 + 1):
            for dx in range(-w // 2, w // 2 + 1):
                if dx * dx + dy * dy <= (w / 2.0) ** 2:
                    put(px, int(cx) + dx, int(cy) + dy, c)


def make(n):
    px = canvas(n)
    s = n / 256.0
    # 蓝色圆角底（带一点下方深色，显得有厚度）
    rrect(px, 8 * s, 8 * s, 248 * s, 248 * s, 58 * s, BLUE)
    rrect(px, 8 * s, 150 * s, 248 * s, 248 * s, 58 * s, BLUE_D)
    rrect(px, 8 * s, 8 * s, 248 * s, 200 * s, 58 * s, BLUE)
    # 后面的卡片（错位，表示一叠）
    rrect(px, 66 * s, 46 * s, 206 * s, 74 * s, 12 * s, (196, 214, 245))
    # 主卡片
    rrect(px, 44 * s, 62 * s, 212 * s, 196 * s, 16 * s, CARD)
    # 三条要点线
    for i, wlen in enumerate([116, 96, 74]):
        y = (94 + i * 27) * s
        rrect(px, 68 * s, y, (68 + wlen) * s, y + 11 * s, 5 * s, (168, 192, 230))
    # 对勾
    line(px, 150 * s, 176 * s, 170 * s, 196 * s, int(11 * s) + 1, GREEN)
    line(px, 170 * s, 196 * s, 210 * s, 150 * s, int(11 * s) + 1, GREEN)
    return px


def dib(px):
    """ICO 里的 BMP：BITMAPINFOHEADER + BGRA 自下而上 + AND 掩码"""
    n = len(px)
    hdr = struct.pack('<IiiHHIIiiII', 40, n, n * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    body = bytearray()
    for y in range(n - 1, -1, -1):
        for x in range(n):
            r, g, b, a = px[y][x]
            body += bytes((b, g, r, a))
    mask_row = ((n + 31) // 32) * 4
    mask = bytearray()
    for y in range(n - 1, -1, -1):
        row = bytearray(mask_row)
        for x in range(n):
            if px[y][x][3] < 128:
                row[x // 8] |= 0x80 >> (x % 8)
        mask += row
    return hdr + bytes(body) + bytes(mask)


def main():
    sizes = [16, 24, 32, 48, 64, 128, 256]
    imgs = [dib(make(n)) for n in sizes]
    out = bytearray(struct.pack('<HHH', 0, 1, len(sizes)))
    offset = 6 + 16 * len(sizes)
    for n, data in zip(sizes, imgs):
        out += struct.pack('<BBBBHHII', 0 if n == 256 else n, 0 if n == 256 else n, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    for data in imgs:
        out += data
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, 'wb').write(out)
    print('icon ->', os.path.abspath(OUT), len(out) // 1024, 'KB', sizes)

    # 顺手导一张 PNG 便于预览（不参与打包）
    n = 256
    px = make(n)
    raw = b''.join(b'\x00' + bytes(v for p in px[y] for v in p) for y in range(n))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', binascii.crc32(tag + data) & 0xffffffff)

    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    pv = os.path.join(os.path.dirname(OUT), 'icon-preview.png')
    open(pv, 'wb').write(png)
    print('preview ->', pv)


if __name__ == '__main__':
    main()
