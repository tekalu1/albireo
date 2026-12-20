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
    label: { type: 'string', description: 'Write the label in the interface language.' },
  },
  required: ['shape', 'x', 'y'],
  additionalProperties: false,
};

export function screenTools(board: ScreenBoardApi): LocalTool[] {
  return [{
    name: 'screen_annotate',
    description: '人の画面（外のアプリの上）に、透明な一時ホワイトボードで印を書いて見せる（入力は奪わない。人は下のアプリをそのまま使える）。' +
      '場所を示して説明するときに使う。shape: pencil（points の折れ線）・rect（x,y,w,h の枠）・circle（x,y,w,h に内接する丸）・' +
      'arrow（x,y から x2,y2 への矢印）・underline（x,y,w の下線）・comment（x,y を指す札。label 必須）・' +
      'point（x,y,w,h の所を指すだけで線は描かない。話しながら指す先）。' +
      'color は red・orange・yellow・green・blue・purple・pink・ink（既定 red）。印には順に 1, 2, … の番号が付き、label はその横に出る。' +
      '説明するときは、語ごとに囲まず、意味のまとまり 2〜4 個を rect か circle で大きめに囲み、label には 12 文字までの役割の見出しを付ける（画面の文を写さない）。線や短いラベルが文字に重ならないように余白を残す。' +
      '話すときは結論を 1 文、続けてまとまりごとに 1 文を [[point:1]]・[[point:2]] … で始めて役割と判断だけを言う（読み上げに合わせて指差しが動く）。まず 2〜4 個で止め、詳しくは聞かれてから。' +
      '座標は 0〜1 なら画面の割合、1 を超えれば直前の screenshot の画像の画素（印ごとに、値が全部 0〜1 なら割合）。' +
      'mode: replace（既定。対象画面の AI の印だけを消して書く）・append（足す）・point（カーソルで指して数秒で消える）。' +
      '別の画面に書いても印は残る。スクロールやアプリの切り替えでその画面の印が、screen_clear で全画面の印が消える。',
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
    description: '全画面から screen_annotate の印と指差しを消す（人が描き足した線は消さない）。',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false },
    run: async () => { board.clearAi(); return 'Cleared the marks on all displays.'; },
  }];
}

/** 道具の呼び出しがスクロールを含むか（スクロールしたらその画面の AI の印は場所がずれるので消す） */
export function scrolls(name: string, args: Record<string, unknown> = {}): boolean {
  if (name === 'scroll') return true;
  if (name !== 'computer_batch' || !Array.isArray(args.actions)) return false;
  return (args.actions as unknown[]).some((a) => {
    if (!a || typeof a !== 'object') return false;
    const o = a as Record<string, unknown>;
    return o.action === 'scroll' || o.name === 'scroll' || o.tool === 'scroll';
  });
}
