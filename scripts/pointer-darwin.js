// Ponte del mouse per macOS (JXA). Legge righe da stdin: vedi src/platform/script-pointer.ts.
// Serve il permesso "Accessibilità" per l'app che lancia Salotto. NON PROVATO su un Mac vero.
ObjC.import("Cocoa");
ObjC.import("CoreGraphics");

function where() {
  return $.CGEventGetLocation($.CGEventCreate($()));
}
function clamp(p) {
  const b = $.CGDisplayBounds($.CGMainDisplayID());
  return { x: Math.min(b.origin.x + b.size.width - 1, Math.max(b.origin.x, p.x)), y: Math.min(b.origin.y + b.size.height - 1, Math.max(b.origin.y, p.y)) };
}
function post(type, p, button) {
  const e = $.CGEventCreateMouseEvent($(), type, $.CGPointMake(p.x, p.y), button);
  $.CGEventPost($.kCGHIDEventTap, e);
}
const held = new Set(); // pulsanti tenuti premuti ("L", "R"), come nel ponte Windows
const dragging = () => (held.has("R") ? "R" : held.has("L") ? "L" : null);
function handle(line) {
  const t = line.trim().split(/\s+/);
  if (t[0] === "m") {
    const c = where();
    const p = clamp({ x: c.x + Number(t[1]), y: c.y + Number(t[2]) });
    const drag = dragging();
    post(drag === "R" ? $.kCGEventRightMouseDragged : drag === "L" ? $.kCGEventLeftMouseDragged : $.kCGEventMouseMoved, p, drag === "R" ? $.kCGMouseButtonRight : $.kCGMouseButtonLeft);
  } else if (t[0] === "d" || t[0] === "u") {
    const right = t[1] === "R";
    const down = t[0] === "d";
    const type = right ? (down ? $.kCGEventRightMouseDown : $.kCGEventRightMouseUp) : down ? $.kCGEventLeftMouseDown : $.kCGEventLeftMouseUp;
    post(type, where(), right ? $.kCGMouseButtonRight : $.kCGMouseButtonLeft);
    if (down) held.add(right ? "R" : "L");
    else held.delete(right ? "R" : "L");
  } else if (t[0] === "w") {
    // DY > 0: la pagina scorre verso il basso = rotellina verso il basso (valore negativo in CoreGraphics)
    // Al massimo 50 tacche per comando (stesso limite del server).
    const lim = (v) => Math.max(-50, Math.min(50, Math.trunc(Number(v)) || 0));
    const e = $.CGEventCreateScrollWheelEvent($(), $.kCGScrollEventUnitLine, 2, -lim(t[2]), -lim(t[1]));
    $.CGEventPost($.kCGHIDEventTap, e);
  }
}

// Alla chiusura (stdin chiuso o segnale di terminazione) un pulsante rimasto giù va rilasciato.
function releaseAll() {
  for (const b of [...held]) handle("u " + b);
}
const input = $.NSFileHandle.fileHandleWithStandardInput;
let buf = "";
for (;;) {
  const data = input.availableData;
  if (data.length === 0) break; // stdin chiuso
  buf += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try {
      handle(line);
    } catch (e) {
      console.log("pointer-darwin: " + e);
    }
  }
}
releaseAll();
