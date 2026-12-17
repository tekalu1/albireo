import { afterEach, expect, test, vi } from 'vitest';
import { DEFAULT_AGENT, NEXUS_MODEL, type AgentProfile } from '@shared/agent';
import { desktopInput, toolsFor } from '../../../src/main/agents/computer';
import { runOpenAI } from '../../../src/main/agents/openai';
import { askComputer } from '../../../src/main/agents/pc-model';
import { noteFailure, retry } from '../../../src/main/agents/connections';
import { AgentError } from '../../../src/main/agents/turn';

const agents: AgentProfile[] = [];
const router: AgentProfile = {
  ...DEFAULT_AGENT, id:'or-verify', kind:'openai-compatible', baseUrl:'https://openrouter.ai/api/v1',
  secretRef:'OPENROUTER_API_KEY', model:'anthropic/claude-haiku-4.5',
};
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: (name:string) => 'test-' + name }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({agents, routing:{skipAt:85}}) }));
afterEach(() => {
  retry(DEFAULT_AGENT);
  agents.splice(0).forEach(retry);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const normal = 'accounts/fireworks/models/deepseek-v4p1-flash-1214';
test.each([412,402,403])('Fireworks の %i で同じ鍵の候補を飛ばし、登録したモデルでその手から続ける', async status => {
  agents.push({ ...router, enabled:false, id:'off', model:'openai/gpt-4o' }, router);
  const { run, invoke } = desktop();
  const fetch = vi.fn()
    .mockResolvedValueOnce(stream({tool_calls:[{index:0,id:'one',function:{name:'computer_elements',arguments:'{"window":1}'}}]}))
    .mockResolvedValueOnce(new Response('',{status}))
    .mockResolvedValueOnce(stream({content:'完了'}))
    .mockResolvedValueOnce(stream({content:'次'}));
  vi.stubGlobal('fetch',fetch);
  expect(await invoke()).toBe('完了');
  expect(await invoke('next')).toBe('次');
  expect(run).toHaveBeenCalledExactlyOnceWith('computer_elements',{window:1});
  const bodies = fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
  expect(bodies.map(b => b.model)).toEqual([DEFAULT_AGENT.model,DEFAULT_AGENT.model,router.model,router.model]);
  expect(bodies[1].messages).toEqual(bodies[2].messages);
  expect(bodies[2]).not.toHaveProperty('reasoning_effort');
  expect(fetch.mock.calls[2][0]).toBe(router.baseUrl + '/chat/completions');
  expect(fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer test-OPENROUTER_API_KEY');
});

test('設定画面から登録した OpenRouter のモデルが空でも画像を渡せる。接続先と鍵の不一致は除く', async () => {
  agents.push({ ...router, id:'invalid', baseUrl:'https://example.invalid/v1' },
    { ...router, kind:'claude-code', baseUrl:'https://openrouter.ai/api', model:'' });
  const fetch = vi.fn().mockResolvedValueOnce(new Response('',{status:412}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'```json\n{"x":123,"y":42}\n```'}}]}));
  vi.stubGlobal('fetch',fetch);
  const png = Buffer.alloc(24);
  png.writeUInt32BE(501,16);
  png.writeUInt32BE(201,20);
  expect(await askComputer(new AbortController().signal,'位置',png)).toEqual({x:246,y:210});
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([DEFAULT_AGENT.baseUrl,router.baseUrl].map(u => u + '/chat/completions'));
  const options = fetch.mock.calls[1][1];
  expect(options.headers.Authorization).toBe('Bearer test-OPENROUTER_API_KEY');
  expect(JSON.parse(options.body)).toEqual({
    model:router.model, max_tokens:128, response_format:{type:'json_object'},
    messages:[expect.objectContaining({role:'system'}),{role:'user',content:[
      {type:'image_url',image_url:{url:'data:image/png;base64,' + png.toString('base64')}},
      {type:'text',text:expect.stringContaining('501 by 201')},
    ]}],
  });
});

test('通常の障害では Fireworks の 3 候補、その後に画像対応の登録だけを使う', async () => {
  agents.push({ ...router, id:'text', model:'vendor/text' }, { ...router, model:'vendor/vision' });
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('',{status:503}))
    .mockResolvedValueOnce(new Response('',{status:503}))
    .mockResolvedValueOnce(new Response('',{status:503}))
    .mockResolvedValueOnce(Response.json({data:[
      {id:'vendor/text',architecture:{input_modalities:['text']}},
      {id:'vendor/vision',architecture:{input_modalities:['text','image']}},
    ]}))
    .mockResolvedValueOnce(stream({content:'完了'}));
  vi.stubGlobal('fetch',fetch);
  expect(await desktop().invoke()).toBe('完了');
  expect(fetch.mock.calls.map(([,options]) => options.body && JSON.parse(options.body).model))
    .toEqual([DEFAULT_AGENT.model,normal,NEXUS_MODEL,undefined,'vendor/vision']);
});

test('登録した別の画像対応先がなければアカウント停止で打ち切る', async () => {
  agents.push({...router,enabled:false},DEFAULT_AGENT);
  const fetch = vi.fn().mockResolvedValueOnce(new Response('',{status:412}));
  vi.stubGlobal('fetch',fetch);
  expect(await desktop().invoke()).toContain('接続に失敗');
  expect(fetch).toHaveBeenCalledOnce();
});

test('会話側で Fireworks の停止を既に確認していれば、最初から登録した OpenAI の鍵を使う', async () => {
  noteFailure(DEFAULT_AGENT, new AgentError('billing','billing'));
  agents.push({ ...router, id:'openai-codex', kind:'codex', secretRef:'OPENAI_API_KEY', baseUrl:undefined, model:'' });
  const fetch = vi.fn().mockResolvedValueOnce(stream({content:'完了'}));
  vi.stubGlobal('fetch',fetch);
  expect(await desktop().invoke()).toBe('完了');
  expect(fetch).toHaveBeenCalledOnce();
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect(options.headers.Authorization).toBe('Bearer test-OPENAI_API_KEY');
  expect(JSON.parse(options.body).model).toBe('gpt-4.1-mini');
});

test('代替モデルが画像の外を選んだときは端へ丸めてクリックしない', async () => {
  noteFailure(DEFAULT_AGENT, new AgentError('billing','billing'));
  agents.push(router);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"x":501,"y":10}'}}]}));
  vi.stubGlobal('fetch',fetch);
  const png = Buffer.alloc(24);
  png.writeUInt32BE(501,16);
  png.writeUInt32BE(201,20);
  await expect(askComputer(new AbortController().signal,'位置',png)).rejects.toThrow('computer.unrecognized');
  expect(fetch).toHaveBeenCalledOnce();
});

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
  // 委譲が要る会話側（Claude Code など）の設定で確かめる。Fireworks の鍵と接続先では道具をそのまま渡す。
  const [use] = toolsFor({ ...DEFAULT_AGENT, kind: 'claude-code', model }, [
    { name:'computer_click', description:'ボタン', inputSchema:{}, run:vi.fn() },
    { name:'computer_elements', description:'一覧', inputSchema:{}, run:vi.fn() },
  ], run);
  const controller = new AbortController();
  const invoke = (turnId = 'test', input?: object) =>
    use.run(input ?? {task:'押して'}, {turnId,signal:controller.signal,setWhere:vi.fn()});
  return { run, controller, invoke };
}

test('Fireworks の鍵と接続先では PC の道具をそのまま渡し、computer_use に包まない', () => {
  const tools = [
    { name:'computer_click', description:'ボタン', inputSchema:{}, run:vi.fn() },
    { name:'computer_drag', description:'描く', inputSchema:{}, run:vi.fn() },
  ];
  expect(toolsFor({ ...DEFAULT_AGENT, kind: 'fireworks' }, tools, vi.fn())).toBe(tools);
  expect(toolsFor({ ...DEFAULT_AGENT, kind: 'openai-compatible' }, tools, vi.fn())).toBe(tools);
  expect(toolsFor({ ...DEFAULT_AGENT, kind: 'claude-code', model: 'claude-haiku-4-5', baseUrl: 'https://api.anthropic.com/v1', secretRef: 'ANTHROPIC_API_KEY' }, tools, vi.fn())
    .map(t => t.name)).toContain('computer_use');
});

test('PC 操作の日本語の指示にも、成功時は黙り必要なときだけ一言で話す方針を入れる', async () => {
  const { invoke } = desktop();
  const fetch = vi.fn().mockResolvedValueOnce(stream({content:'完了'}));
  vi.stubGlobal('fetch', fetch);
  await invoke();
  const system = JSON.parse(fetch.mock.calls[0][1].body).messages[0].content as string;
  expect(system).toContain('作業が成功したら既定では何も言わない');
  expect(system).toContain('「〜しますね」の宣言');
  expect(system).toContain('作業の途中の実況');
});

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
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([3500,3500,3500,3500,3500,3500]);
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

test('実行中の再依頼は待つよう返し、終わった後の再依頼は新たに実行する', async () => {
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
  expect(await invoke('next',{task:'確認して'})).toContain('押下通知');
  expect(run).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenCalledTimes(3);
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

test('追加登録がないときの一覧と座標は Fireworks の 3 候補だけを使う', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('', {status:503}))
    .mockResolvedValueOnce(new Response('', {status:504}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"x":123,"y":42}'}}]}));
  vi.stubGlobal('fetch',fetch);
  expect(await askComputer(new AbortController().signal,'位置',Buffer.from('png'))).toEqual({x:123,y:42});
  expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).model)).toEqual([DEFAULT_AGENT.model,normal,NEXUS_MODEL]);
  for (const [url,options] of fetch.mock.calls) {
    expect(url).toBe(DEFAULT_AGENT.baseUrl + '/chat/completions');
    expect(options.redirect).toBe('error');
  }
});
