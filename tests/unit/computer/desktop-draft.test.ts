// 人が画面に描いた絵（画面の一時ホワイトボード）を、次の送信（文字・声）に添える（src/main/content/pleiad-host.ts）
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  dir: '',
  sent: [] as { channel: string; payload: any }[],
  turns: [] as any[],
  lang: 'ja',
}));
vi.mock('electron', () => ({
  app: { getPath: () => h.dir, on: vi.fn() },
  BrowserWindow: class {}, WebContentsView: class {}, ipcMain: { on: vi.fn() }, nativeTheme: {}, net: {},
  protocol: { handle: vi.fn() }, screen: {}, session: {}, shell: {},
}));
vi.mock('../../../src/main/agents', () => ({ sendTurn: (req: any) => { h.turns.push(req); return { ok: true }; } }));
vi.mock('../../../src/main/ipc/handle', () => ({ handle: vi.fn(), sendTo: (_w: unknown, channel: string, payload: unknown) => { h.sent.push({ channel, payload }); } }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ lang: h.lang }) }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => ({ isDestroyed: () => false }) }));

h.dir = mkdtempSync(join(tmpdir(), 'albireo-draft-'));
const host = await import('../../../src/main/content/pleiad-host');
const link = await import('../../../src/main/computer/board-link');

const pic = { name: 'screen-memo.png', png: new Uint8Array([1, 2, 3]), thumb: new Uint8Array([4]) };
beforeEach(() => { h.sent.length = 0; h.turns.length = 0; h.lang = 'ja'; host.setDesktopDraftPicture(null); });
afterAll(() => rmSync(h.dir, { recursive: true, force: true }));

test('mergeDesktop: 画面の絵だけでも下書きにし、コンテンツの窓の絵の後ろに足す', () => {
  expect(host.mergeDesktop(null, null)).toBeNull();
  const only = host.mergeDesktop(null, pic)!;
  expect(only.pictures).toEqual([{ id: host.DESKTOP_PICTURE_ID, name: 'screen-memo.png', png: pic.png, thumb: pic.thumb, commentIds: [] }]);
  expect(only.notes).toEqual([]);
  const notes = { notes: [], pictures: [{ id: 'chat:c1:image:1', name: 'a.png', png: new Uint8Array([9]), commentIds: [] }], sent: { token: 3 } };
  const both = host.mergeDesktop(notes, pic)!;
  expect(both.pictures.map((p) => p.id)).toEqual(['chat:c1:image:1', host.DESKTOP_PICTURE_ID]);
  expect(both.sent).toEqual({ token: 3 });
});

test('送るときに絵を userData に残して添付し、本文に画面メモの 1 行を足す。送ったら人の線を消す知らせを出す', () => {
  const onSent = vi.fn();
  const off = link.onDesktopDraftSent(onSent);
  link.linkDesktopDraft(host.setDesktopDraftPicture);
  link.pushDesktopDraft(pic);
  expect(host.hasNotes()).toBe(true);
  // 確かめ用の peekSend は消さない
  const peek = host.peekSend('ここを直して');
  expect(peek.attachments).toHaveLength(1);
  expect(host.hasNotes()).toBe(true);
  host.sendWithNotes({ text: 'ここを直して', via: 'voice' } as any);
  const req = h.turns[0];
  expect(req.text).toBe(`ここを直して\n\n${host.desktopNote('ja')}`);
  expect(req.attachments).toHaveLength(1);
  expect(req.attachments[0]).toMatch(/screen-\d+0\.png$/);
  expect([...readFileSync(req.attachments[0])]).toEqual([1, 2, 3]);
  // コンテンツの窓の下書きは無かったので notesSent は出さない。頼みの行の縮み絵は出す
  expect(h.sent.some((s) => s.channel === 'content:notesSent')).toBe(false);
  const notice = h.sent.find((s) => s.channel === 'content:sent')!.payload;
  expect(notice.pictures).toHaveLength(1);
  expect(notice.pictures[0].thumb).toBe(`data:image/png;base64,${Buffer.from([4]).toString('base64')}`);
  expect(onSent).toHaveBeenCalledOnce();
  expect(host.hasNotes()).toBe(false);
  // 次の頼みには添えない
  host.sendWithNotes({ text: 'ありがとう', via: 'text' } as any);
  expect(h.turns[1].text).toBe('ありがとう');
  expect(h.turns[1].attachments ?? []).toHaveLength(0);
  off();
});

test('英語の設定では英語の 1 行。取り下げた（null）絵は添えない', () => {
  h.lang = 'en';
  host.setDesktopDraftPicture(pic);
  host.setDesktopDraftPicture(null);
  expect(host.peekSend('hi').text).toBe('hi');
  host.setDesktopDraftPicture(pic);
  expect(host.peekSend('hi').text).toBe(`hi\n\n${host.desktopNote('en')}`);
  expect(host.desktopNote('en')).toMatch(/Screen memo/);
});

test('画面メモの行には人のコメントを文字でも足す（改行は 1 行にする）', () => {
  const comments = ['ここを\n直して', '件名も'];
  expect(host.desktopNote('ja', comments)).toBe('［画面メモ：添付の絵は、人が自分の画面に描き込んだもの。コメント: 「ここを 直して」 / 「件名も」］');
  expect(host.desktopNote('en', comments)).toContain('Comments: "ここを 直して" / "件名も"');
  expect(host.desktopNote('ja')).toBe('［画面メモ：添付の絵は、人が自分の画面に描き込んだもの］');
});
