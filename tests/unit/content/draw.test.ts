// content_open・content_draw・content_list の入口の試験（8 色・全種類の窓・ステップ解説と戻る所）。
// 窓（Pleiad の preview-windows.cjs）は pleiad-host.ts の中なので、ここでは pleiad-host を手元の表に差し替える。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerTool } from '../../../src/main/tools/registry';
import type { Shown } from '../../../src/main/content/pleiad-host';
import { loadSettings } from '../../../src/main/store/settings';

vi.mock('../../../src/main/store/settings', () => ({ loadSettings: vi.fn(() => ({ lang: 'ja' })) }));

const hoisted = vi.hoisted(() => ({
  shown: new Map<string, unknown>(),
  open: new Map<string, { pinned: boolean }>(),
  pushed: [] as string[],
  changed: [] as string[],
}));

vi.mock('electron', () => ({ net: {}, app: { getPath: () => '/tmp' } }));
vi.mock('../../../src/main/ipc/handle', () => ({ handle: vi.fn(), sendTo: (_w: unknown, ch: string, p: { id: string }) => { if (ch === 'content:changed') hoisted.changed.push(p.id); } }));
vi.mock('../../../src/main/tools/registry', () => ({ registerTool: vi.fn() }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => ({ isDestroyed: () => false }) }));
vi.mock('../../../src/main/content/pleiad-host', () => ({
  addShown: (s: Shown) => { const full = { ...s, n: 1 }; hoisted.shown.set(s.id, full); return full; },
  allShown: () => [...hoisted.shown.values()],
  getShown: (id: string) => hoisted.shown.get(id),
  forgetShown: (id: string) => hoisted.shown.delete(id),
  showTab: (s: Shown) => { if (!hoisted.open.has(s.id)) hoisted.open.set(s.id, { pinned: false }); return true; },
  openTabs: () => hoisted.open,
  closeTab: (id: string) => hoisted.open.delete(id),
  pushMarks: (s: Shown) => { hoisted.pushed.push(s.id); return 1; },
  onReread: vi.fn(), onTabsChange: vi.fn(), registerPleiadHost: vi.fn(), peekSend: vi.fn(), sentDir: () => '/tmp',
  windowsSummary: () => [], pointContent: vi.fn(),
}));

const content = await import('../../../src/main/content/index');
const { listContent, resolveDrawId } = content;
type Result = ReturnType<typeof content.drawContent>;
/** 道具の結果（ToolResult）の文の部分だけを 1 つの文字列にする */
const text = (r: Result) => (typeof r === 'string' ? r : r.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n'));
const openContent = async (input: Parameters<typeof content.openContent>[0]) => text(await content.openContent(input));
const drawContent = (...args: Parameters<typeof content.drawContent>) => text(content.drawContent(...args));
const get = (id: string) => hoisted.shown.get(id) as Shown;
const idOf = (msg: string) => /id: (c\d+)/.exec(msg)![1]!;

beforeEach(() => {
  hoisted.shown.clear(); hoisted.open.clear(); hoisted.pushed.length = 0; hoisted.changed.length = 0;
});

it('最初の印にも描き足しにも、画面の言語と表の位置の決め方を伝える', () => {
  content.registerContent();
  for (const name of ['content_open', 'content_draw']) {
    const tool = vi.mocked(registerTool).mock.calls.find(([t]) => t.name === name)![0];
    expect(tool.inputSchema).toMatchObject({ properties: {
      step: { description: expect.stringContaining('interface language') },
      marks: { items: { properties: {
        label: { description: expect.stringContaining('interface language') },
        targetText: { description: expect.stringContaining('without line or selector') },
        selector: { description: expect.stringMatching(/prefer targetText.*header excluded/) },
      } } },
    } });
  }
});

describe('content_open（全種類の窓に印とステップ）', () => {
  it('合計行は設定の言語で表示し、元の値は保つ', async () => {
    const table = { columns: ['City', 'Price'], rows: [['東京', 10], ['大阪', 20]], sum: true };
    vi.mocked(loadSettings).mockReturnValueOnce({ ...loadSettings(), lang: 'en' });
    expect(get(idOf(await openContent({ table }))).text).toBe('City,Price\n東京,10\n大阪,20\nTotal,30');
    expect(get(idOf(await openContent({ table }))).text).toContain('合計,30');
  });
  it('表の題は英語設定で日本語のまま出さず、英語の題と表の値は保つ', async () => {
    const table = { columns: ['Company'], rows: [['東京']] };
    for (const [title, expected] of [['料金比較', 'Table'], ['', 'Table'], ['Pricing', 'Pricing']]) {
      vi.mocked(loadSettings).mockReturnValueOnce({ ...loadSettings(), lang: 'en' });
      const s = get(idOf(await openContent({ title, table })));
      expect(s.title).toBe(expected);
      expect(s.text).toContain('東京');
    }
    expect(get(idOf(await openContent({ table }))).title).toBe('表');
    expect(get(idOf(await openContent({ title: '料金比較', table }))).title).toBe('料金比較');
  });
  it('Markdown に最初の印とステップを渡せる', async () => {
    const msg = await openContent({ kind: 'markdown', title: '設計', markdown: '# 題\n## 認証\n本文',
      marks: [{ shape: 'rect', targetText: '認証', color: 'blue' }], step: { current: 1, total: 3, title: '認証の流れ' } });
    const s = get(idOf(msg));
    expect(msg).toContain('印 1 個');
    expect(msg).toContain('ステップ 1 / 3');
    expect(s.marks).toEqual([{ shape: 'rect', targetText: '認証', color: 'blue' }]);
    expect(s.step).toEqual({ current: 1, total: 3, title: '認証の流れ' });
    expect(s.scroll).toBe(true);
    expect(s.drawSeq).toBe(1);
  });
  it('表・HTML にも渡せる。置き場所の分からない印は数えて知らせる', async () => {
    const t = await openContent({ kind: 'table', table: { columns: ['a'], rows: [[1], [2]] }, marks: [{ shape: 'rect', line: 2 }] });
    expect(get(idOf(t)).marks).toHaveLength(1);
    const h = await openContent({ kind: 'html', html: '<button id="submit">送る</button>', marks: [{ shape: 'circle', selector: '#submit' }, { shape: 'rect' } as never] });
    expect(get(idOf(h)).marks).toHaveLength(1);
    expect(h).toContain('置き場所の分からない印 1 個');
  });
});

describe('content_draw（全種類・replace・append・clear）', () => {
  it('replace は表の列を変えず、印だけの操作だと日英で知らせる', async () => {
    const id = idOf(await openContent({ table: { columns: ['Monthly', 'Yearly'], rows: [[10, 120]] } }));
    const mark = [{ shape: 'rect', targetText: 'Yearly' }];
    const opts = { mode: 'replace', scroll: false } as const;
    expect(drawContent(id, mark, opts)).toContain('印（注釈）だけです。表の列など、プレビューの中身は変わっていません');
    vi.mocked(loadSettings).mockReturnValueOnce({ ...loadSettings(), lang: 'en' });
    const en = drawContent(id, mark, opts);
    expect(en).toContain('Only annotations');
    expect(en).toContain('The preview content, including any table columns, is unchanged');
    expect(get(id).text).toBe('Monthly,Yearly\n10,120');
  });
  it('コードのタブに行で描け、画像の窓ではないと弾かない。ページへ直に届ける', async () => {
    const id = idOf(await openContent({ kind: 'markdown', title: 'code', markdown: 'a\nb\nc' }));
    const msg = drawContent(id, [{ shape: 'rect', line: 2, endLine: 3, color: 'orange', label: '検証' }]);
    expect(msg).toContain('印を 1 個描きました');
    expect(msg).toContain('いま指している所: line 2-3（検証）');
    expect(hoisted.pushed).toEqual([id]);
    expect(get(id).marks![0]!.color).toBe('orange');
  });
  it('replace で前の印を消し、step と focus を content_list で返す', async () => {
    const id = idOf(await openContent({ kind: 'markdown', markdown: 'x' }));
    drawContent(id, [{ shape: 'rect', line: 1 }, { shape: 'arrow', line: 2 }]);
    const msg = drawContent(id, [{ shape: 'underline', selector: 'h2:nth-of-type(2)', color: 'green' }],
      { mode: 'replace', step: { current: 2, total: 4, title: 'トークン検証ロジック' } });
    expect(msg).toContain('前の印を消して印を 1 個描きました（いま 1 個）');
    expect(msg).toContain('ステップ 2 / 4「トークン検証ロジック」');
    const row = listContent().find((r) => r.id === id)!;
    expect(row.step).toEqual({ current: 2, total: 4, title: 'トークン検証ロジック' });
    expect(row.focus).toBe('selector h2:nth-of-type(2)');
  });
  it('append は足し、送る先は新しい印。clear は全部消す', async () => {
    const id = idOf(await openContent({ kind: 'markdown', markdown: 'x' }));
    drawContent(id, [{ shape: 'rect', line: 1 }]);
    drawContent(id, [{ shape: 'pencil', points: [[0.1, 0.1], [0.4, 0.2]], color: 'pink' }], { mode: 'append' });
    expect(get(id).marks).toHaveLength(2);
    expect(get(id).focusIndex).toBe(1);
    const msg = drawContent(id, [], { mode: 'clear' });
    expect(msg).toContain('印を全部消しました');
    expect(get(id).marks).toBeUndefined();
  });
  it('step: null でステップを消す', async () => {
    const id = idOf(await openContent({ kind: 'markdown', markdown: 'x', step: { current: 1, total: 2 } }));
    drawContent(id, [], { step: null });
    expect(listContent()[0]!.step).toBeUndefined();
  });
  it('無い窓は、出ている窓を挙げて知らせる', async () => {
    await openContent({ kind: 'markdown', markdown: 'x' });
    await openContent({ kind: 'markdown', markdown: 'y' });
    expect(drawContent('c999', [{ shape: 'rect', line: 1 }])).toMatch(/窓 c999 はありません。いま出ている窓: c\d+（markdown）・c\d+（markdown）/);
  });
});

describe('id の解き方（resolveDrawId）', () => {
  it('そのまま → 「window c3」から c3 → タブが 1 枚だけならそれ', async () => {
    const id = idOf(await openContent({ kind: 'markdown', markdown: 'x' }));
    expect(resolveDrawId(id)).toBe(id);
    expect(resolveDrawId(`window ${id}`)).toBe(id);
    expect(resolveDrawId(undefined)).toBe(id);
    expect(resolveDrawId('code')).toBe(id);
  });
});
