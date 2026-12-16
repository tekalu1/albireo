import { expect, test, vi } from 'vitest';
import { askComputer } from '../../../src/main/agents/pc-model';
import { choose, pixels } from '../../../src/main/computer/grounding';
import { absolute } from '../../../src/main/computer/platform/win32/mouse';

vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({agents:[], routing:{skipAt:85}}) }));
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: (name:string) => process.env[name] }));

const rect = { x:-1920, y:10, w:1920, h:1080 };
const item = { n:2, name:'確認', role:'button', actionable:true, fillable:false, rect };

test('0〜1000 の両端、中央、負の原点、境界外', () => {
  expect(pixels(rect,{x:0,y:1000})).toEqual({x:-1920,y:1089});
  expect(pixels(rect,{x:1000,y:500})).toEqual({x:-1,y:550});
  expect(() => pixels(rect,{x:-1,y:10})).toThrow();
  expect(() => pixels(rect,{x:1,y:1001})).toThrow();
  for (const x of [-1920,-1,0,1580,1919]) {
    expect(Math.floor(absolute(x,-1920,3840)*3840/65536)-1920).toBe(x);
  }
});

test('番号はモデルを通さず、名前なら一覧だけを渡し、失敗時も画像を撮らない', async () => {
  const capture = vi.fn();
  const ask = vi.fn(async (_prompt:string) => ({id:2}));
  expect(await choose({n:2},[item],ask,capture)).toEqual({n:2});
  expect(ask).not.toHaveBeenCalled();
  expect(await choose({target:'確認'},[item],ask,capture)).toEqual({n:2});
  expect(ask).toHaveBeenCalledWith(expect.stringContaining('button "確認" [ref=2]'));
  expect(ask.mock.calls[0][0]).not.toContain('1920');
  ask.mockResolvedValueOnce({id:9});
  await expect(choose({target:'確認'},[item],ask,capture)).rejects.toThrow();
  await expect(choose({n:99},[],ask,capture)).rejects.toThrow();
  await expect(choose({target:'確認'},[{...item,actionable:false,fillable:true}],ask,capture)).rejects.toThrow('computer.number');
  expect(capture).not.toHaveBeenCalled();
});

test('直接押せる候補がない場合だけ原寸画像を 1 回使う', async () => {
  const png = Buffer.from('test');
  const ask = vi.fn(async () => ({x:500,y:500}));
  const result = await choose({target:'青い四角'},[],ask,async () => ({png,rect}));
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('青い四角'),png);
  expect(result.point).toEqual({x:-960,y:550});
});

test.runIf(process.env.ALBIREO_GROUNDING === '1')('Fireworks の番号回答と専用画像の座標回答', async () => {
  const signal = AbortSignal.timeout(30000);
  const ask = (q:string,png?:Buffer) => askComputer(signal,q,png);
  const start = performance.now();
  const result = await choose({target:'確認'},[{...item,n:1,name:'戻る'},item],ask,vi.fn());
  expect(result.n).toBe(2);
  console.log('番号回答 ms',performance.now()-start);
  const { readFileSync } = await import('node:fs');
  const png = readFileSync(process.env.ALBIREO_SAMPLE!);
  const box = { x:0,y:0,w:png.readUInt32BE(16),h:png.readUInt32BE(20) };
  const goal = await choose({target:'ひらく リンク'},[],ask,async () => ({rect:box,png}));
  console.info('テスト画面の座標',goal.point);
  expect(goal.point!.x).toBeGreaterThanOrEqual(8);
  expect(goal.point!.x).toBeLessThan(56);
  expect(goal.point!.y).toBeGreaterThanOrEqual(75);
  expect(goal.point!.y).toBeLessThan(100);
},35000);
