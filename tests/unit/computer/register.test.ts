import { beforeEach, expect, test, vi } from 'vitest';
import { registerStopHandler } from '../../../src/main/stop-all';
import { clearTools, getTool } from '../../../src/main/tools/registry';
import { registerComputer, stopShortcut } from '../../../src/main/computer';

const fake = vi.hoisted(() => {
  const keys = new Map<string,()=>void>();
  return {
    keys, quit:()=>{}, off:false, enabled:true, stopPressed:vi.fn(()=>false),
    agent:vi.fn(), voice:vi.fn(), clear:vi.fn(), ipc:new Map<string,()=>void>(),
    hotkeys:{
      register(key:string,fn:()=>void):boolean { keys.set(key,fn); return true; },
      isRegistered:(key:string)=>keys.has(key), unregister:(key:string)=>keys.delete(key),
    },
    where:vi.fn(), capture:vi.fn(async () => ({rect:{x:0,y:0,w:100,h:100},png:Buffer.from('sample')})),
    broadcast:vi.fn(), click:vi.fn(), tick:0, pos:{x:0,y:0},
  };
});
vi.mock('electron',()=>({
  globalShortcut:fake.hotkeys,app:{once:(_:string,fn:()=>void)=>{fake.quit=fn;}},
}));
vi.mock('../../../src/main/agents',()=>({subscribeStream:vi.fn(),askComputer:async()=>({x:500,y:500})}));
vi.mock('../../../src/main/app-ipc',()=>({getAppState:()=>({off:fake.off}),setAppState:vi.fn()}));
vi.mock('../../../src/main/ipc/handle',()=>({
  handle:(name:string,fn:()=>void)=>fake.ipc.set(name,fn),broadcast:fake.broadcast,
}));
vi.mock('../../../src/main/store/secrets',()=>({getSecret:()=>undefined}));
vi.mock('../../../src/main/store/settings',()=>({loadSettings:()=>({permissions:{borrowMouse:fake.enabled}})}));
vi.mock('../../../src/main/computer/overlay',()=>({Overlay:class {point(){} clear=fake.clear; hideBrowser(){}}}));
vi.mock('../../../src/main/computer/platform/win32',()=>({
  win32:()=>({stopPressed:fake.stopPressed}),
  windowsDesktop:{windows:()=>[{hwnd:1,pid:2,title:'試験用'}],elements:async()=>[],close(){}},
}));
vi.mock('../../../src/main/computer/platform/win32/mouse',()=>({
  capture:fake.capture,
  mouseFor:()=>({
    cursor:()=>fake.pos,inputTick:()=>fake.tick,check:()=>true,
    move(p:typeof fake.pos){fake.pos=p; return ++fake.tick;},click:fake.click,
  }),
}));
vi.mock('node:timers/promises',()=>({
  setTimeout:(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)),
}));

beforeEach(() => {
  vi.clearAllMocks();
  fake.ipc.clear();
  registerStopHandler('agent', fake.agent);
  registerStopHandler('voice', fake.voice);
});

test('常時の停止キーは Mac では Option+Delete を使う（強制終了の Option+Esc と紛らわしくない）', () => {
  expect(stopShortcut('darwin')).toBe('Control+Alt+Backspace');
  expect(stopShortcut('win32')).toBe('Control+Alt+Escape');
});

test('星・キャラの停止要求はマウスを先に返し、途中で失敗しても声を止める', () => {
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    registerComputer();
    fake.agent.mockImplementationOnce(()=>{ throw Error('test'); });
    fake.ipc.get('computer:stop')!();
    expect(fake.clear).toHaveBeenCalledBefore(fake.agent);
    expect(fake.agent).toHaveBeenCalledBefore(fake.voice);
    expect(fake.voice).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('app.stopFailed','agent');
  } finally { fake.quit(); clearTools(); warn.mockRestore(); }
});

test.runIf(process.platform==='win32')('常時の停止キーと借用中だけの Esc、OFF、借用の禁止、画面なしでの一括停止',async () => {
  vi.useFakeTimers();
  registerComputer();
  const ctx = {turnId:'1',signal:new AbortController().signal,setWhere:fake.where};
  const click = () => getTool('computer_click')!.run({window:1,target:'青い四角'},ctx);
  try {
    expect([...fake.keys.keys()]).toEqual(['Control+Alt+Escape']);
    await getTool('computer_windows')!.run({},ctx);
    fake.off=true;
    expect(await click()).toBe('computer.stopped');
    fake.off=false;
    fake.enabled=false;
    expect(await click()).toBe('computer.mouseDisabled');
    expect(fake.capture).not.toHaveBeenCalled();
    fake.enabled=true;
    const first=click();
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.keys.has('Escape')).toBe(false);
    fake.keys.get('Control+Alt+Escape')!();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await first).toBe('computer.stopped');
    expect(fake.where).not.toHaveBeenCalled();
    ctx.turnId='2';
    const second=click();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fake.where).toHaveBeenCalledWith('mouse');
    expect(fake.pos).toEqual({x:50,y:50});
    fake.keys.get('Escape')!();
    expect(fake.keys.has('Escape')).toBe(false);
    expect(fake.pos).toEqual({x:0,y:0});
    await vi.advanceTimersByTimeAsync(100);
    expect(await second).toBe('computer.stopped');
    expect(fake.click).not.toHaveBeenCalled();
    expect(fake.agent).toHaveBeenCalledTimes(2);
    expect(fake.voice).toHaveBeenCalledTimes(2);
    expect(fake.broadcast.mock.calls.map(([channel,event])=>[channel,event.phase])).toEqual(
      ['countdown','cancelled','countdown','borrowing','returned'].map(phase=>['computer:borrow',phase]));
  } finally { fake.quit(); clearTools(); vi.useRealTimers(); }
  expect(fake.keys.size).toBe(0);
});

test.runIf(process.platform==='win32')('停止キーが競合したら登録できるまで同時押しを検知する', async () => {
  vi.useFakeTimers();
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const register=vi.spyOn(fake.hotkeys,'register').mockReturnValueOnce(false);
  clearTools();
  try {
    registerComputer();
    expect(fake.keys.size).toBe(0);
    fake.stopPressed.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.agent).toHaveBeenCalledTimes(1);
    expect(fake.voice).toHaveBeenCalledTimes(1);
    fake.stopPressed.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(4900);
    expect([...fake.keys.keys()]).toEqual(['Control+Alt+Escape']);
    fake.stopPressed.mockClear();
    await vi.advanceTimersByTimeAsync(100);
    expect(fake.stopPressed).not.toHaveBeenCalled();
  } finally {
    fake.quit();
    clearTools();
    register.mockRestore();
    warn.mockRestore();
    vi.useRealTimers();
  }
});
