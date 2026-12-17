// 案 A：角の星（orb）・横の吹き出し・押すと開くメインの画面（panel）・借りる知らせ。持ち主：単位 A。
// 見た目と動きの正は mockups/main/desk.html（?layout=a）と main.html。React は形を 1 回描くだけで、
// 動き・状態は controller.ts が DOM を直に動かす（モックと同じ書き方で、ばねと字幕をそのまま写すため）。
import { useEffect, useRef } from 'react';
import { MainNotes } from '../pleiad-adapter/MainNotes';
import { startMain } from './controller';

export function MainApp() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => startMain(root.current!), []);
  return (
    <div className="shell" ref={root} data-mode="orb">
      <div className="res res-a">
        <div className="bubble" data-bubble hidden>
          <span className="b-where" data-where hidden><span data-icon="globe" /><span data-i18n="where.browser" /></span>
          <p className="b-caption" data-cap aria-hidden="true" />
        </div>
        <button className="b-orb" type="button" data-orb data-press data-press-scale="--press-orb" data-tip data-tip-side="left"
          data-i18n-label="orb.open"><canvas data-cv /></button>
        <section className="panel" data-panel hidden>
          <header>
            <span className="mark" data-i18n="app.name" />
            {/* 更新の知らせ（モック mockups/update の .up-slot）。準備できたときだけ［再起動して更新］が入る */}
            <span className="up-slot" data-up />
            <button className="ui-btn" type="button" data-settings data-icon="settings" data-i18n-label="btn.settings" data-tip data-tip-side="bottom" />
            <button className="ui-btn" type="button" data-min data-icon="chev-d" data-i18n-label="orb.close" data-tip data-tip-side="bottom" />
          </header>
          <div className="mid">
            <canvas className="b-wave" data-wave aria-hidden="true" />
            <button className="char" type="button" data-char role="switch" aria-checked="true" data-press data-press-scale="--press-stage"
              data-tip data-i18n-label="char.sleep"><canvas data-cv-p /></button>
            <div className="where-slot"><span className="b-where" data-where-p hidden><span data-icon="globe" /><span data-i18n="where.browser" /></span></div>
            {/* 直前の 1 往復（人の頼みと AI の返事の全文）。次の頼みまで残し、長ければこの欄の中でスクロールする */}
            <div className="p-log" data-log>
              <p className="p-req" data-req-p hidden />
              <p className="b-caption" data-cap-p aria-hidden="true" />
            </div>
          </div>
          <footer>
            {/* プレビューで付けたコメントの束（Pleiad の CommentTray。入力欄の上） */}
            <div className="p-comments"><MainNotes /></div>
            <form className="b-composer ui-shine" data-comp autoComplete="off">
              <button className="ui-btn mic" type="button" data-mic data-icon="mic" data-i18n-label="btn.mic" data-kbd="kbd.mic" data-tip
                aria-pressed="false" data-toggle="danger" />
              <input type="text" data-inp data-i18n-ph="composer.ph" data-i18n-label="composer.ph" enterKeyHint="send" />
              <span className="send-slot" data-slot>
                <button className="ui-btn" type="submit" data-send data-variant="pri" data-icon="send" data-i18n-label="btn.send" data-kbd="kbd.send" data-tip hidden />
                <button className="ui-btn" type="button" data-stop data-variant="ai" data-icon="stop" data-i18n-label="btn.stop" data-kbd="kbd.stop" data-tip hidden />
              </span>
            </form>
          </footer>
        </section>
      </div>
      <div className="b-toast" data-toast role="status" hidden>
        <span className="count">
          <svg viewBox="0 0 28 28"><circle className="trk" cx="14" cy="14" r="11" /><circle className="arc" data-arc cx="14" cy="14" r="11" pathLength={1} strokeDasharray="1" strokeDashoffset="0" /></svg>
          <span data-icon="cursor" />
        </span>
        <span className="txt"><span className="t1" data-t1 data-i18n="toast.borrow" /><span className="t2" data-t2 data-i18n="toast.borrow.sub" /></span>
        <button className="ui-btn" type="button" data-toast-stop data-size="sm" data-icon="close" data-i18n-label="btn.stop" data-kbd="kbd.stop" data-tip data-tip-side="top" />
      </div>
      <p className="sr" data-live aria-live="polite" />
    </div>
  );
}
