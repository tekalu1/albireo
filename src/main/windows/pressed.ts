// macOS で、ほかのアプリから何かを引いてきている（ドラッグ中）か、左ボタンが押されているか、引いてきている中身。
// クリックを通さない窓（setIgnoreMouseEvents）は、OS からのドラッグのイベントが届かない（実機で確かめた）。
// そこでドラッグの間だけ本体がポインターとボタンを見張り、離した位置が星の上ならドラッグ用ペーストボードから中身を読む。
// どれも権限は要らない（CoreGraphics と AppKit の C / Objective-C を koffi で呼ぶ）。
import koffi from 'koffi';

let state: (() => boolean) | null = null;

/** 左ボタンが押されているか（CoreGraphics の CGEventSourceButtonState）。読めない環境では false */
export function leftButtonDown(): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    if (!state) {
      const lib = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
      const fn = lib.func('bool CGEventSourceButtonState(int, int)');
      // 0 = kCGEventSourceStateCombinedSessionState、0 = kCGMouseButtonLeft
      state = () => !!fn(0, 0);
    }
    return state();
  } catch {
    state = () => false;
    return false;
  }
}

interface DragApi {
  /** ドラッグ用ペーストボードの changeCount（ドラッグを始めるたびに増える） */
  count(): number;
  /** いまドラッグされているファイルのパスとテキスト */
  read(): { files: string[]; texts: string[] };
}

let dragApi: DragApi | null = null;
let dragState: { lastCount: number; active: boolean } | null = null;

function api(): DragApi {
  if (dragApi) return dragApi;
  koffi.load('/System/Library/Frameworks/AppKit.framework/AppKit');
  const objc = koffi.load('/usr/lib/libobjc.A.dylib');
  const getClass = objc.func('void* objc_getClass(const char*)');
  const sel = objc.func('void* sel_registerName(const char*)');
  const msg1 = objc.func('void* objc_msgSend(void*, void*, void*)');
  const msg0 = objc.func('void* objc_msgSend(void*, void*)');
  const msg0n = objc.func('unsigned long objc_msgSend(void*, void*)');
  const msg1s = objc.func('void* objc_msgSend(void*, void*, const char*)');
  const msg1n = objc.func('void* objc_msgSend(void*, void*, unsigned long)');
  const msgStr = objc.func('const char* objc_msgSend(void*, void*)');
  const NSString = getClass('NSString');
  const NSPasteboard = getClass('NSPasteboard');
  if (!NSString || !NSPasteboard) throw new Error('AppKit class not found');
  const ns = (s: string) => msg1s(NSString, sel('stringWithUTF8String:'), s);
  // NSDragPboard 定数の実際の値は「Apple CFPasteboard drag」（@"NSDragPboard" ではない）
  const dragName = ns('Apple CFPasteboard drag');
  const selPasteboard = sel('pasteboardWithName:');
  const selChange = sel('changeCount');
  const selPlist = sel('propertyListForType:');
  const selString = sel('stringForType:');
  const selCount = sel('count');
  const selAt = sel('objectAtIndex:');
  const selUtf8 = sel('UTF8String');
  const pasteboard = () => msg1(NSPasteboard, selPasteboard, dragName);
  const str = (obj: unknown, selName: unknown): string | null => {
    if (!obj) return null;
    const v = msgStr(obj, selName);
    return typeof v === 'string' && v ? v : null;
  };
  const typeNames = {
    files: ns('NSFilenamesPboardType'),
    url: ns('public.file-url'),
    text: ns('public.utf8-plain-text'),
    textOld: ns('NSStringPboardType'),
  };
  const read = () => {
    const files: string[] = [];
    const texts: string[] = [];
    const pb = pasteboard();
    if (!pb) return { files, texts };
    const plist = msg1(pb, selPlist, typeNames.files);
    if (plist) {
      const n = Number(msg0n(plist, selCount));
      for (let i = 0; i < n; i++) {
        const p = str(msg1n(plist, selAt, i), selUtf8);
        if (p) files.push(p);
      }
    }
    if (!files.length) {
      const u = str(msg1(pb, selString, typeNames.url), selUtf8);
      if (u && /^file:\/\//i.test(u)) {
        try { files.push(decodeURIComponent(new URL(u).pathname)); } catch { /* 読めない URL は捨てる */ }
      }
    }
    if (!files.length) {
      const t = str(msg1(pb, selString, typeNames.text), selUtf8) ?? str(msg1(pb, selString, typeNames.textOld), selUtf8);
      if (t) texts.push(t);
    }
    return { files, texts };
  };
  dragApi = {
    count: () => { const pb = pasteboard(); return pb ? Number(msg0n(pb, selChange)) : 0; },
    read,
  };
  return dragApi;
}

/**
 * ドラッグの最中か。ドラッグ用ペーストボードはドラッグを始めるたびに changeCount が増え、終わっても中身は残るので、
 * 増えたことと左ボタンが押されていることを合わせて見る。ウィンドウを動かしている間や、文字を範囲選択している間は変わらない。
 */
export function dragSessionActive(): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    const a = api();
    const count = a.count();
    if (!dragState) dragState = { lastCount: count, active: false };
    const down = leftButtonDown();
    if (count !== dragState.lastCount) {
      dragState.lastCount = count;
      if (down) dragState.active = true;
    }
    if (!down) dragState.active = false;
    return dragState.active;
  } catch (e) {
    console.error('[drag] detect failed', e);
    dragApi = { count: () => 0, read: () => ({ files: [], texts: [] }) };
    return false;
  }
}

/** いまドラッグされているもの（ファイルのパスか、選択したテキスト）。読めなければ空 */
export function readDragPayload(): { files: string[]; texts: string[] } {
  if (process.platform !== 'darwin') return { files: [], texts: [] };
  try { return api().read(); } catch { return { files: [], texts: [] }; }
}
