import { expect, test, vi } from 'vitest';
import { settle } from '../../../src/main/computer/settle.mjs';
import { decision, compareFrame } from '../../../src/main/computer/wait';

const rect = {x:0,y:0,w:400,h:200};
const button = {role:'Button',name:'保存済み',n:1,actionable:true,fillable:false,rect};
test('変化してから 400ms 静止するまでローカルで待つ',async () => {
  let now=0;
  const result=await settle({
    grab:async () => compareFrame({rect,bgra:Buffer.alloc(4*rect.w*rect.h,now<200?0:200)}),
    ask:null, now:()=>now, sleep:async ms=>{now+=ms;}, timeoutMs:2000,
  });
  expect(result).toMatchObject({status:'success',asks:0,sawChange:true,waitedMs:600});
});

test('条件が いいえ でも画面が変わらなくても、2 秒ごとに聞き直して はい なら終わる',async () => {
  let now=0, calls=0;
  const result=await settle({
    grab:async () => compareFrame({rect,bgra:Buffer.alloc(4*rect.w*rect.h,100)}),
    ask:async () => (++calls === 1 ? {ok:true,p:0} : {ok:true,p:0.9}),
    now:()=>now, sleep:async ms=>{now+=ms;}, timeoutMs:20000,
  });
  expect(result).toMatchObject({status:'success',asks:2,sawChange:false,p:0.9});
  expect(result.waitedMs).toBeGreaterThanOrEqual(2900);
  expect(result.waitedMs).toBeLessThanOrEqual(3200);
});

test('Mac の灰色のコマ（長辺 320 画素）はそのまま比べる', () => {
  const rect = {x:10,y:20,w:640,h:400};
  const gray = new Uint8Array(320*200).fill(128);
  expect(compareFrame({rect,gray,width:320,height:200})).toEqual({gray,width:320,height:200});
});

test('条件の判定は名前で行い、名前がない場合だけ画像を付ける。壊れた応答で成功しない',async () => {
  const image=vi.fn(async ()=>Buffer.from('sample'));
  const request=vi.fn()
    .mockResolvedValueOnce(Response.json({answers:{done:{type:'noul',noul:.98}}}))
    .mockResolvedValueOnce(Response.json({answers:{done:{type:'noul',noul:10}}}));
  vi.stubGlobal('fetch',request);
  try {
    const ask=(items:typeof button[])=>decision('保存済み？','test',AbortSignal.timeout(2000),items,image);
    expect(await ask([button])).toEqual({ok:true,p:.98});
    expect(image).not.toHaveBeenCalled();
    expect(JSON.parse(request.mock.calls[0][1].body).state[0]).toEqual({type:'text',text:'[["Button","保存済み"]]'});
    expect(await ask([])).toMatchObject({ok:false});
    expect(image).toHaveBeenCalledOnce();
    expect(JSON.parse(request.mock.calls[1][1].body).state[0].type).toBe('image_url');
  } finally { vi.unstubAllGlobals(); }
});

test.runIf(process.env.ALBIREO_DECISION === '1')('試験用の一覧で保存済みの条件を確認',async () => {
  const result=await decision('Is there a button called 保存済み?',process.env.OPENROUTER_API_KEY!,
    AbortSignal.timeout(9000),[button],vi.fn());
  expect(result.ok).toBe(true);
  expect(result.p).toBeGreaterThan(.5);
},10000);
