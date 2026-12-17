'use strict';
// macOS の CoreGraphics を koffi で直接呼ぶ（borrow の Mouse は同期 API なので、ヘルパーを介さずに呼ぶ）。
// - 最後の入力の時刻: CGEventSourceSecondsSinceLastEventType（全種類）
// - カーソル: CGEventCreate + CGEventGetLocation
// - マウスの移動と左クリック: CGEventCreateMouseEvent + CGEventPost（HID の tap）
// - 点の下の窓と対象の窓の位置: CGWindowListCopyWindowInfo
// 座標は CoreGraphics のグローバル座標（point）。
const K_CF_UTF8 = 0x08000100;
const K_CF_NUMBER_DOUBLE = 13;
const K_CG_WINDOW_LIST_ON_SCREEN_ONLY = 1;
const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS = 16;
const K_CG_EVENT_MOUSE_MOVED = 5;
const K_CG_EVENT_LEFT_MOUSE_DOWN = 1;
const K_CG_EVENT_LEFT_MOUSE_UP = 2;
const K_CG_EVENT_LEFT_MOUSE_DRAGGED = 6;
const K_CG_HID_EVENT_TAP = 0;
const K_CG_EVENT_SOURCE_COMBINED_SESSION = 0;
const K_CG_ANY_INPUT_EVENT_TYPE = 0xffffffff;
const OVERLAY_LAYER = 1000; // Pleiad のオーバーレイ（screen-saver の段）。写さない・当てない

const types = new WeakMap();

function defineTypes(koffi) {
  if (types.has(koffi)) return types.get(koffi);
  const CGPoint = koffi.struct('AB_CGPoint', { x: 'double', y: 'double' });
  const CGSize = koffi.struct('AB_CGSize', { width: 'double', height: 'double' });
  const CGRect = koffi.struct('AB_CGRect', { origin: CGPoint, size: CGSize });
  const defined = { CGPoint, CGSize, CGRect };
  types.set(koffi, defined);
  return defined;
}

/** @param koffi require('koffi') */
function createMacCg(koffi) {
  defineTypes(koffi);
  const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
  const f = {
    secondsSinceLastEvent: cg.func('double CGEventSourceSecondsSinceLastEventType(int32_t stateID, uint32_t eventType)'),
    createEvent: cg.func('void* CGEventCreate(void* source)'),
    getLocation: cg.func('AB_CGPoint CGEventGetLocation(void* event)'),
    createMouseEvent: cg.func('void* CGEventCreateMouseEvent(void* source, uint32_t mouseType, AB_CGPoint position, uint32_t mouseButton)'),
    post: cg.func('void CGEventPost(uint32_t tap, void* event)'),
    windowList: cg.func('void* CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeToWindow)'),
    release: cf.func('void CFRelease(void* ref)'),
    makeString: cf.func('void* CFStringCreateWithCString(void* alloc, str cStr, uint32_t encoding)'),
    arrayCount: cf.func('long CFArrayGetCount(void* array)'),
    arrayValue: cf.func('void* CFArrayGetValueAtIndex(void* array, long index)'),
    dictValue: cf.func('void* CFDictionaryGetValue(void* dict, void* key)'),
    numberValue: cf.func('bool CFNumberGetValue(void* number, int type, _Out_ double *value)'),
    rectFromDict: cf.func('bool CGRectMakeWithDictionaryRepresentation(void* dict, _Out_ AB_CGRect *rect)'),
  };
  const key = name => f.makeString(null, name, K_CF_UTF8);
  const keys = {
    number: key('kCGWindowNumber'),
    pid: key('kCGWindowOwnerPID'),
    layer: key('kCGWindowLayer'),
    alpha: key('kCGWindowAlpha'),
    bounds: key('kCGWindowBounds'),
  };

  function numberOf(ref) {
    if (!ref) return null;
    const out = [0];
    return f.numberValue(ref, K_CF_NUMBER_DOUBLE, out) ? out[0] : null;
  }

  function postMouse(type) {
    const loc = cursor();
    const event = f.createMouseEvent(null, type, { x: loc.x, y: loc.y }, 0);
    if (!event) throw new Error('computer.input');
    try { f.post(K_CG_HID_EVENT_TAP, event); } finally { f.release(event); }
  }

  function cursor() {
    const event = f.createEvent(null);
    if (!event) throw new Error('computer.input');
    try {
      const p = f.getLocation(event);
      return { x: p.x, y: p.y };
    } finally { f.release(event); }
  }

  function readWindow(dict) {
    const id = numberOf(f.dictValue(dict, keys.number));
    if (id === null) return null;
    const pid = numberOf(f.dictValue(dict, keys.pid)) ?? 0;
    const layer = numberOf(f.dictValue(dict, keys.layer)) ?? 0;
    const alpha = numberOf(f.dictValue(dict, keys.alpha)) ?? 1;
    const boundsDict = f.dictValue(dict, keys.bounds);
    const rc = {};
    if (!boundsDict || !f.rectFromDict(boundsDict, rc)) return null;
    const b = rc.origin, s = rc.size;
    return { id, pid, layer, alpha, bounds: { x: b.x, y: b.y, w: s.width, h: s.height } };
  }

  /** 画面の窓を 1 回だけ読み、対象の窓と点の下の窓を返す（点の下は手前から順に最初の窓） */
  function probe(x, y, targetId) {
    const array = f.windowList(K_CG_WINDOW_LIST_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS, 0);
    if (!array) return { target: null, at: null };
    try {
      let target = null, at = null;
      const count = f.arrayCount(array);
      for (let i = 0; i < count; i++) {
        const dict = f.arrayValue(array, i);
        if (!dict) continue;
        const win = readWindow(dict);
        if (!win) continue;
        if (win.id === targetId && win.layer === 0) target = { id: win.id, pid: win.pid, bounds: win.bounds };
        if (at || win.pid <= 0 || win.alpha <= 0) continue;
        if (win.pid === process.pid && win.layer >= OVERLAY_LAYER) continue;
        const b = win.bounds;
        if (x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h) at = { id: win.id, pid: win.pid, bounds: b };
      }
      return { target, at };
    } finally { f.release(array); }
  }

  return {
    now: () => Date.now(),
    cursor,
    /** 最後の入力の時刻（エポック ms）。取れなければ null */
    inputTick() {
      try {
        const seconds = f.secondsSinceLastEvent(K_CG_EVENT_SOURCE_COMBINED_SESSION, K_CG_ANY_INPUT_EVENT_TYPE);
        if (!Number.isFinite(seconds) || seconds < 0 || seconds > 1e9) return null;
        return Date.now() - seconds * 1000;
      } catch { return null; }
    },
    probe,
    postMove(x, y) {
      const event = f.createMouseEvent(null, K_CG_EVENT_MOUSE_MOVED, { x, y }, 0);
      if (!event) throw new Error('computer.input');
      try { f.post(K_CG_HID_EVENT_TAP, event); } finally { f.release(event); }
    },
    postClick() {
      postMouse(K_CG_EVENT_LEFT_MOUSE_DOWN);
      postMouse(K_CG_EVENT_LEFT_MOUSE_UP);
    },
    postDown() { postMouse(K_CG_EVENT_LEFT_MOUSE_DOWN); },
    postUp() { postMouse(K_CG_EVENT_LEFT_MOUSE_UP); },
    postDrag(x, y) {
      const event = f.createMouseEvent(null, K_CG_EVENT_LEFT_MOUSE_DRAGGED, { x, y }, 0);
      if (!event) throw new Error('computer.input');
      try { f.post(K_CG_HID_EVENT_TAP, event); } finally { f.release(event); }
    },
  };
}

module.exports = { createMacCg };
