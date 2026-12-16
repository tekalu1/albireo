// 案 A：角の星（orb）と、押すと開くメインの画面（panel）。持ち主：単位 A。
// 骨組み：星・キャラ・入力欄・マイク・設定ボタンを出し、入力を agent:send に送って返事を字幕に出すまで。
// 見た目と動きの正は mockups/main/desk.html（?layout=a）と main.html。仕上げは単位 A。
import { useEffect, useRef, useState } from 'react';
import type { CharacterState, MainWindowMode } from '@shared/app';
import { Albireo, type CharacterHandle } from '../foundation';

const SHINE: Partial<Record<CharacterState, { color: string; hi: string; gl: number; gp: number; sp: number }>> = {
  on: { color: '--c-ink-4', hi: '--c-ink-2', gl: 0.7, gp: 6, sp: 1 },
  listening: { color: '--c-human', hi: '--c-human-hi', gl: 1, gp: 8, sp: 1.4 },
  thinking: { color: '--c-ai', hi: '--c-ai-hi', gl: 1, gp: 10, sp: 2.6 },
  operating: { color: '--c-ai', hi: '--c-ai-hi', gl: 1, gp: 8, sp: 1.6 },
  speaking: { color: '--c-ai', hi: '--c-ai-hi', gl: 0.9, gp: 7, sp: 1.2 },
};

export function MainApp() {
  const [mode, setMode] = useState<MainWindowMode>('orb');
  const orbCv = useRef<HTMLCanvasElement>(null);
  const panelCv = useRef<HTMLCanvasElement>(null);
  const capRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const micRef = useRef<HTMLButtonElement>(null);
  const chars = useRef<CharacterHandle[]>([]);
  const shine = useRef<ReturnType<ReturnType<typeof Albireo>['ui']['shine']> | null>(null);

  useEffect(() => {
    const A = Albireo();
    A.ui.mount();
    chars.current = [orbCv.current, panelCv.current].filter(Boolean).map((c) => A.createCharacter(c!, { state: 'on' }));
    if (formRef.current) shine.current = A.ui.shine(formRef.current);
    const offs = [
      window.albireo.on('app:state', ({ state }) => {
        chars.current.forEach((c) => c.setState(state));
        const s = SHINE[state];
        if (s) { shine.current?.set(s); shine.current?.speed(s.sp); }
      }),
      window.albireo.on('voice:level', ({ level }) => chars.current.forEach((c) => c.setLevel(level))),
      window.albireo.on('voice:mic', ({ level }) => chars.current.forEach((c) => c.setMic(level))),
      window.albireo.on('agent:stream', (ev) => {
        if (ev.type === 'end' && capRef.current) A.ui.caption(capRef.current, ev.text, { who: 'ai' }).all();
      }),
      window.albireo.on('win:mainMode', ({ mode: m }) => setMode(m)),
    ];
    return () => { offs.forEach((f) => f()); chars.current.forEach((c) => c.destroy()); };
  }, []);

  useEffect(() => {
    if (mode === 'panel') inputRef.current?.focus({ preventScroll: true });
  }, [mode]);

  const open = async (m: MainWindowMode) => {
    Albireo().ui.sfx(m === 'panel' ? 'emerge' : 'close');
    await window.albireo.invoke('win:setMainMode', { mode: m });
    setMode(m);
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputRef.current?.value.trim();
    if (!text) return;
    inputRef.current!.value = '';
    Albireo().ui.sfx('send');
    if (capRef.current) Albireo().ui.caption(capRef.current, text, { who: 'human' }).all();
    void window.albireo.invoke('agent:send', { text, via: 'text' });
  };

  const toggleMic = () => {
    const btn = micRef.current!;
    const muted = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(muted));
    Albireo().ui.swapIcon(btn, muted ? 'mic-off' : 'mic');
    chars.current.forEach((c) => c.setState(muted ? 'muted' : 'on'));
    void window.albireo.invoke('voice:setMic', { on: !muted });
  };

  return (
    <div className="shell" data-mode={mode}>
      <button className="b-orb" type="button" data-press data-press-scale="--press-orb" data-i18n-label="orb.open"
        hidden={mode !== 'orb'} onClick={() => open('panel')}>
        <canvas ref={orbCv} />
      </button>
      <section className="panel" hidden={mode !== 'panel'}>
        <header>
          <span className="mark" data-i18n="app.name" />
          <button className="ui-btn" type="button" data-icon="settings" data-i18n-label="btn.settings" data-tip data-tip-side="bottom"
            onClick={() => window.albireo.invoke('win:open', { page: 'settings' })} />
          <button className="ui-btn" type="button" data-icon="chev-d" data-i18n-label="orb.close" data-tip data-tip-side="bottom"
            onClick={() => open('orb')} />
        </header>
        <div className="mid">
          <span className="char"><canvas ref={panelCv} /></span>
          <p className="b-caption" ref={capRef} aria-live="polite" />
        </div>
        <footer>
          <form className="b-composer ui-shine" ref={formRef} autoComplete="off" onSubmit={onSubmit}>
            <button className="ui-btn mic" ref={micRef} type="button" data-icon="mic" data-i18n-label="btn.mic" data-tip
              aria-pressed="false" data-toggle="danger" onClick={toggleMic} />
            <input ref={inputRef} type="text" data-i18n-ph="composer.ph" data-i18n-label="composer.ph" enterKeyHint="send" />
          </form>
        </footer>
      </section>
    </div>
  );
}
