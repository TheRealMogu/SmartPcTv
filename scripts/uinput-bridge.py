#!/usr/bin/env python3
"""Ponte tra il server Salotto e ydotoold.

Node non sa parlare su socket unix a datagrammi, ydotoold sì. Questo processo
resta in vita e legge da stdin righe di terne "tipo codice valore" (struct
input_event di Linux, es. "2 0 15" = REL_X +15); ogni terna parte come un
datagramma verso il socket di ydotoold. Una riga = un gruppo di eventi in
ordine (di solito chiuso da "0 0 0", SYN_REPORT).
"""
import os
import signal
import socket
import struct
import sys

path = os.environ.get("YDOTOOL_SOCKET") or os.path.join(
    os.environ.get("XDG_RUNTIME_DIR", "/tmp"), ".ydotool_socket"
)
sock = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)

EV_KEY = 1
BUTTONS = (0x110, 0x111)  # BTN_LEFT, BTN_RIGHT
pressed = set()  # pulsanti tenuti giù: alla chiusura del ponte vanno rilasciati


def release_all():
    for c in sorted(pressed):
        try:
            sock.sendto(struct.pack("llHHi", 0, 0, EV_KEY, c, 0), path)
            sock.sendto(struct.pack("llHHi", 0, 0, 0, 0, 0), path)
        except OSError:
            pass
    pressed.clear()


def on_term(_sig, _frame):
    release_all()
    sys.exit(0)


signal.signal(signal.SIGTERM, on_term)
signal.signal(signal.SIGHUP, on_term)

for line in sys.stdin:
    nums = line.split()
    try:
        vals = [int(x) for x in nums]
        if len(vals) % 3:
            raise ValueError("terne incomplete")
        for i in range(0, len(vals), 3):
            t, c, v = vals[i : i + 3]
            pkt = struct.pack("llHHi", 0, 0, t, c, v)  # fuori intervallo: struct.error
            sock.sendto(pkt, path)
            if t == EV_KEY and c in BUTTONS:
                (pressed.add if v else pressed.discard)(c)
    except (ValueError, OSError, struct.error) as e:
        print(f"uinput-bridge: {e} ({path})", file=sys.stderr, flush=True)

release_all()
