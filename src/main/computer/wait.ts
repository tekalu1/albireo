// Pleiad の settle と decider を、対象の窓だけで使う。静止の比較は端末内で行う。
import { setTimeout as sleep } from 'node:timers/promises';
import { settle, SETTLE } from './settle.mjs';
import { capture, readFrame, type Frame } from './platform/mouse';
import type { Element, WindowTarget } from './platform/types';

export function compareFrame(frame: Frame) {
  const { rect } = frame;
  if ('gray' in frame) {
    // Mac のヘルパーは既に長辺 320 画素以下の灰色のコマを返す
    return { gray: frame.gray, width: frame.width, height: frame.height };
  }
  const { bgra } = frame;
  const stride = Math.ceil(Math.max(rect.w,rect.h)/SETTLE.frameEdge);
  const width = Math.ceil(rect.w/stride), height = Math.ceil(rect.h/stride);
  const gray = new Uint8Array(width*height);
  let i = 0;
  for (let y=0; y<rect.h; y+=stride) for (let x=0; x<rect.w; x+=stride) {
    const k = 4*(y*rect.w+x);
    gray[i++] = (bgra[k] + 2*bgra[k+1] + bgra[k+2]) >> 2;
  }
  return { gray, width, height };
}

/** 条件付きで明示的に待つときだけ OpenRouter に聞く。名前が取れれば画像は付けない。 */
export async function decision(until:string, key:string, signal:AbortSignal, items:Element[], image:()=>Promise<Buffer>) {
  const names = items.filter(i => i.name).map(i => [i.role,i.name.slice(0,250)]);
  const state = names.length ? [{type:'text', text:JSON.stringify(names)}] :
    [{type:'image_url',image_url:{url:'data:image/png;base64,'+(await image()).toString('base64')}}];
  try {
    const res = await fetch('https://openrouter.ai/api/alpha/decisions',{
      method:'POST', redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(6000)]),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','X-Title':'Albireo'},
      body:JSON.stringify({
        model:'perplexity/pplx-decider-v1.2',state,
        questions:{ done:{ type:'noul', instructions:until, criteria:{true:'Yes',false:'No'} } },
      }),
    });
    if (!res.ok) throw new Error();
    const data = await res.json() as { answers:{ done:{ type:string; noul:number } } };
    const {type,noul:p} = data.answers.done;
    if (type === 'noul' && Number.isFinite(p) && p>=0 && p<=1) return {ok:true as const,p};
  } catch { signal.throwIfAborted(); }
  return {ok:false as const,code:'computer.decision'};
}

export async function waitUntil(win:WindowTarget, signal:AbortSignal, timeoutMs:number,
  elements:()=>Promise<Element[]>, until?:string, key?:string) {
  const ask = until ? async () => {
    if (!key) return {skip:'computer.key'};
    return decision(until,key,signal,await elements(),async () => (await capture(win)).png);
  } : null;
  return settle({
    grab:async () => compareFrame(await readFrame(win)), ask, timeoutMs,
    sleep:ms => sleep(ms,undefined,{signal}), check:() => signal.throwIfAborted(),
  });
}
