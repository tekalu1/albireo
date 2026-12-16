import { afterEach, expect, test, vi } from 'vitest';
import { DEFAULT_AGENT, NEXUS_MODEL } from '@shared/agent';
import { desktopInput, toolsFor } from '../../../src/main/agents/computer';
import { runOpenAI } from '../../../src/main/agents/openai';
import { askFireworks } from '../../../src/main/computer/grounding';

vi.mock('../../../src/main/store/secrets', () => ({ getSecret: () => 'test-only' }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const normal = 'accounts/fireworks/models/deepseek-v4p1-flash-1214';
test('利用者の追記指定は言い換えた操作の置換指定より優先し、明示した置換は保つ', () => {
  const proposed = { window:1, n:2, text:'次の一文', mode:'replace' };
  expect(desktopInput(proposed,'内容は消さないで、行を変えて次の一文と入力')).toEqual({...proposed,mode:'newLine'});
  expect(desktopInput(proposed,'続きを書いて')).toEqual({...proposed,mode:'append'});
  expect(desktopInput(proposed,'全文を置き換えて')).toBe(proposed);
});

function stream(delta: object, done = true) {
  return new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n' + (done ? 'data: [DONE]\n\n' : ''));
}
function desktop(model = DEFAULT_AGENT.model) {
  const run = vi.fn(async () => [{ type:'text' as const, text:'ok' }]);
  const [use] = toolsFor({ ...DEFAULT_AGENT, model }, [
    { name:'computer_click', description:'ボタン', inputSchema:{}, run:vi.fn() },
    { name:'computer_elements', description:'一覧', inputSchema:{}, run:vi.fn() },
  ], 85, run);
  const controller = new AbortController();
  const invoke = (turnId = 'test', input: object = {task:'押して'}) =>
    use.run(input, {turnId,signal:controller.signal,setWhere:vi.fn()});
  return { run, controller, invoke };
}

test('途中の 503・応答の途切れでは同じ推論だけをやり直し、実行済みの操作と途中の返答は重ねない', async () => {
  const {run, invoke} = desktop();
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('', {status:503}))
    .mockResolvedValueOnce(stream({tool_calls:[{ index:0, id:'one', function:{name:'computer_elements',arguments:'{"window":1}'} }]}))
    .mockResolvedValueOnce(stream({content:'途中'},false))
    .mockResolvedValueOnce(stream({content:'完了'}));
  vi.stubGlobal('fetch',fetch);
  expect(await invoke()).toBe('完了');
  expect(run).toHaveBeenCalledExactlyOnceWith('computer_elements',{window:1});
  const bodies = fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
  expect(bodies.map(b => b.model)).toEqual([DEFAULT_AGENT.model, normal, normal, NEXUS_MODEL]);
  expect(bodies[2].messages).toEqual(bodies[3].messages);
  expect(bodies[3].messages.at(-1)).toMatchObject({role:'tool',content:'ok'});
});

test('時間切れは 1 件ずつ短く区切り、1 巡で止めて直後の新しい依頼で再開する', async () => {
  const {invoke} = desktop();
  const timeout = vi.spyOn(AbortSignal,'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('','TimeoutError')));
  const fetch = vi.fn(async (_url, {signal}) => { signal.throwIfAborted(); return stream({content:'完了'}); });
  vi.stubGlobal('fetch',fetch);
  expect(await invoke()).toContain('接続に失敗');
  expect(await invoke()).toContain('接続に失敗');
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([3500,3500,3500]);
  timeout.mockRestore();
  expect(await invoke('next')).toBe('完了');
});

test('アプリが押下を受け取ったら結果をすぐ返し、同じ回答内の2回目の押下も追加の通信も行わない', async () => {
  const {run, invoke} = desktop();
  run.mockResolvedValue([{type:'text', text:'ok: verified click delivered'}]);
  const fetch = vi.fn().mockResolvedValueOnce(stream({tool_calls:[
    {index:0,id:'one',function:{name:'computer_click',arguments:'{"n":1}'}},
    {index:1,id:'two',function:{name:'computer_click',arguments:'{"target":"もう一度"}'}},
  ]}));
  vi.stubGlobal('fetch',fetch);
  expect(await invoke()).toContain('押下通知を受け取った');
  expect(run).toHaveBeenCalledExactlyOnceWith('computer_click',{n:1});
  expect(fetch).toHaveBeenCalledOnce();
});

test('展開済みのメニューの項目を順に渡し、読めないときは推測も再クリックもさせない', async () => {
  const {run, invoke} = desktop();
  const data = '{"name":"ファイル","items":["開く","保存","終了"]}';
  run.mockResolvedValueOnce([{type:'text', text:'ok: verified menu expanded ' + data}])
    .mockResolvedValueOnce([{type:'text', text:'computer.menuUnverified'}]);
  const fetch = vi.fn(async () => stream({tool_calls:[
    {index:0,id:'one',function:{name:'computer_click',arguments:'{"n":1}'}},
  ]}));
  vi.stubGlobal('fetch',fetch);
  expect(await invoke()).toContain(data);
  expect(await invoke('next')).toContain('メニュー項目を確認できませんでした');
  expect(run).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('確認のための再依頼は直前の結果を返す。途中の手と利用者の次の依頼では新たに操作できる', async () => {
  const {run, invoke} = desktop();
  run.mockResolvedValue([{type:'text', text:'ok: verified click delivered'}]);
  const fetch = vi.fn(async () => stream({tool_calls:[
    {index:0,id:'one',function:{name:'computer_click',arguments:'{"n":1}'}},
  ]}));
  vi.stubGlobal('fetch',fetch);
  const first = invoke('test',{task:'先に押して',more:true});
  expect(await invoke()).toContain('実行中');
  expect(await first).toContain('押下通知');
  expect(await invoke()).toContain('押下通知');
  expect(await invoke('test',{task:'確認して',more:true})).toContain('操作済み');
  expect(run).toHaveBeenCalledTimes(2);
  expect(await invoke('next')).toContain('押下通知');
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(run).toHaveBeenCalledTimes(3);
});

test('利用者の停止を時間切れとして再試行しない', async () => {
  const {invoke, controller} = desktop();
  const fetch = vi.fn(async () => { controller.abort(); throw new TypeError('network'); });
  vi.stubGlobal('fetch',fetch);
  await expect(invoke()).rejects.toMatchObject({name:'AbortError'});
  expect(fetch).toHaveBeenCalledOnce();
});

test('Nexus 用の鍵で設定済みなら初めから Nexus にだけつなぐ', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(stream({content:'完了'}));
  vi.stubGlobal('fetch',fetch);
  expect(await desktop(NEXUS_MODEL).invoke()).toBe('完了');
  expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe(NEXUS_MODEL);
});

test('Claude Code を使わない直結でも PC 操作を始めた後の 503 は操作を重ねずに切り替える', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(stream({tool_calls:[{index:0,id:'one',function:{name:'computer_click',arguments:'{"window":1,"n":2}'}}]}))
    .mockResolvedValueOnce(new Response('',{status:503}))
    .mockResolvedValueOnce(stream({content:'完了'}));
  vi.stubGlobal('fetch',fetch);
  const runTool = vi.fn(async () => [{type:'text' as const, text:'ok'}]);
  const delta = vi.fn();
  await runOpenAI({
    profile:{...DEFAULT_AGENT,kind:'openai-compatible'}, key:'test-only', signal:new AbortController().signal,
    system:'', history:[{role:'user',text:'押して',at:0,id:'test'}], images:[], delta, runTool,
    tools:[{name:'computer_click', description:'ボタン', inputSchema:{}, run:vi.fn()}],
  });
  expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).model)).toEqual([DEFAULT_AGENT.model,DEFAULT_AGENT.model,normal]);
  expect(runTool).toHaveBeenCalledExactlyOnceWith('computer_click',{window:1,n:2});
  expect(delta).toHaveBeenCalledExactlyOnceWith('完了');
});

test('一覧と座標の推論も同じ順で切り替え、Fireworks の外に送らない', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('', {status:503}))
    .mockResolvedValueOnce(new Response('', {status:504}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"x":123,"y":42}'}}]}));
  vi.stubGlobal('fetch',fetch);
  expect(await askFireworks('test-only',new AbortController().signal,'位置',Buffer.from('png'))).toEqual({x:123,y:42});
  expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).model)).toEqual([DEFAULT_AGENT.model,normal,NEXUS_MODEL]);
  for (const [url,options] of fetch.mock.calls) {
    expect(url).toBe(DEFAULT_AGENT.baseUrl + '/chat/completions');
    expect(options.redirect).toBe('error');
  }
});
