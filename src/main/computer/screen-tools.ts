// 画面の一時ホワイトボードの道具（screen_annotate・screen_clear）。外のアプリの上の透明の窓（overlay.ts）に書く。
// 引数の形は Pleiad の PC 操作の道具と同じく title を必須にする（作業中の札に出す）。
import { SCREEN_COLORS, SCREEN_SHAPES } from '@shared/computer';
import type { LocalTool } from './elements';
import { ANNOTATE_MODES, MARKS_MAX, POINTS_MAX } from './screen-marks';

/** 画面の書き込みの口（overlay.ts の Overlay が満たす） */
export interface ScreenBoardApi {
  annotate(args: Record<string, unknown>): Promise<string>;
  clearAi(): void;
}

const coord = { type: 'number' };
/** 点は [x, y] の 2 つの数 */
const PAIR = 2;
const MARK_SCHEMA = {
  type: 'object',
  properties: {
    shape: { type: 'string', enum: [...SCREEN_SHAPES] },
    color: { type: 'string', enum: [...SCREEN_COLORS] },
    x: coord, y: coord, w: coord, h: coord, x2: coord, y2: coord,
    points: { type: 'array', maxItems: POINTS_MAX, items: { type: 'array', items: coord, minItems: PAIR, maxItems: PAIR } },
    label: { type: 'string' },
  },
  required: ['shape', 'x', 'y'],
  additionalProperties: false,
};

export function screenTools(board: ScreenBoardApi): LocalTool[] {
  return [{
    name: 'screen_annotate',
    description: '人の画面（外のアプリの上）に、透明な一時ホワイトボードで印を書いて見せる（入力は奪わない。人は下のアプリをそのまま使える）。' +
      '場所を示して説明するときに使う。shape: pencil（points の折れ線）・rect（x,y,w,h の枠）・circle（x,y,w,h に内接する丸）・' +
      'arrow（x,y から x2,y2 への矢印）・underline（x,y,w の下線）・comment（x,y を指す札。label 必須）。' +
      'color は red・orange・yellow・green・blue・purple・pink・ink（既定 red）。label を付けると図形の近くに札で出す。' +
      '座標は 0〜1 なら画面の割合、1 を超えれば直前の screenshot の画像の画素（印ごとに、値が全部 0〜1 なら割合）。' +
      'mode: replace（既定。前の印を消して書く）・append（足す）・point（カーソルで指して数秒で消える）。' +
      '印は screen_clear・スクロール・人がほかのアプリへ移ったときに消える。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        mode: { type: 'string', enum: [...ANNOTATE_MODES] },
        marks: { type: 'array', minItems: 1, maxItems: MARKS_MAX, items: MARK_SCHEMA },
      },
      required: ['title', 'marks'],
      additionalProperties: false,
    },
    run: (input) => board.annotate(input),
  }, {
    name: 'screen_clear',
    description: 'screen_annotate で人の画面に書いた印と指差しを消す（人が描き足した線は消さない）。',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false },
    run: async () => { board.clearAi(); return 'Cleared the marks on the screen.'; },
  }];
}

/** 道具の呼び出しがスクロールを含むか（スクロールしたら AI の印は場所がずれるので消す） */
export function scrolls(name: string, args: Record<string, unknown> = {}): boolean {
  if (name === 'scroll') return true;
  if (name !== 'computer_batch' || !Array.isArray(args.actions)) return false;
  return (args.actions as unknown[]).some((a) => {
    if (!a || typeof a !== 'object') return false;
    const o = a as Record<string, unknown>;
    return o.action === 'scroll' || o.name === 'scroll' || o.tool === 'scroll';
  });
}
