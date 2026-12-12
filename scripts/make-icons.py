#!/usr/bin/env python3
"""Genera le icone della PWA (PNG, solo libreria standard). Forme semplici: uno schermo su sfondo accento."""
import math
import os
import struct
import sys
import zlib

ACCENT = (0, 113, 227)
WHITE = (245, 245, 247)


def rrect_sd(px, py, cx, cy, hw, hh, r):
    """Distanza con segno da un rettangolo arrotondato (negativa dentro)."""
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    return math.hypot(max(dx, 0), max(dy, 0)) + min(max(dx, dy), 0) - r


def render(size, ss=3):
    rows = []
    cx = size / 2
    # schermo: contorno
    sw, sh, sr, st = size * 0.30, size * 0.20, size * 0.055, size * 0.055
    scy = size * 0.45
    # base
    bw, bh = size * 0.13, size * 0.03
    bcy = size * 0.73
    # collo
    nw, nh = size * 0.02, size * 0.055
    ncy = size * 0.665
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            acc = [0.0, 0.0, 0.0]
            hit = 0
            for sy in range(ss):
                for sx in range(ss):
                    px = x + (sx + 0.5) / ss
                    py = y + (sy + 0.5) / ss
                    d_out = rrect_sd(px, py, cx, scy, sw, sh, sr)
                    d_in = rrect_sd(px, py, cx, scy, sw - st, sh - st, max(sr - st, 1))
                    on = (d_out <= 0 and d_in > 0) or rrect_sd(px, py, cx, bcy, bw, bh, bh) <= 0 or rrect_sd(px, py, cx, ncy, nw, nh, 0) <= 0
                    if on:
                        hit += 1
            a = hit / (ss * ss)
            row += bytes(int(ACCENT[i] * (1 - a) + WHITE[i] * a) for i in range(3))
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


out = sys.argv[1] if len(sys.argv) > 1 else "public/app"
os.makedirs(out, exist_ok=True)
for name, size in (("icon-180.png", 180), ("icon-192.png", 192), ("icon-512.png", 512)):
    with open(os.path.join(out, name), "wb") as f:
        f.write(render(size))
    print("scritto", name)
