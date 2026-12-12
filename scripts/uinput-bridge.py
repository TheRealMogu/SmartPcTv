#!/usr/bin/env python3
"""Ponte tra il server Salotto e ydotoold.

Node non sa parlare su socket unix a datagrammi, ydotoold sì. Questo processo
resta in vita e legge da stdin righe di terne "tipo codice valore" (struct
input_event di Linux, es. "2 0 15" = REL_X +15); ogni terna parte come un
datagramma verso il socket di ydotoold. Una riga = un gruppo di eventi in
ordine (di solito chiuso da "0 0 0", SYN_REPORT).
"""
import os
import socket
import struct
import sys

path = os.environ.get("YDOTOOL_SOCKET") or os.path.join(
    os.environ.get("XDG_RUNTIME_DIR", "/tmp"), ".ydotool_socket"
)
sock = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)

for line in sys.stdin:
    nums = line.split()
    try:
        vals = [int(x) for x in nums]
        if len(vals) % 3:
            raise ValueError("terne incomplete")
        for i in range(0, len(vals), 3):
            t, c, v = vals[i : i + 3]
            sock.sendto(struct.pack("llHHi", 0, 0, t, c, v), path)
    except (ValueError, OSError) as e:
        print(f"uinput-bridge: {e} ({path})", file=sys.stderr, flush=True)
