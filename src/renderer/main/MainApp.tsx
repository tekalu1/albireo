// 星を起点に、左の列に会話と入力欄、上に道具を置く。
import { useEffect, useRef } from 'react';
import { MainNotes } from '../pleiad-adapter/MainNotes';
import { startMain } from './controller';

/** 場所の札（アイコン・名前・経過時間）。中身は controller.ts が替える */
function Where() {
  return (
    <span className="b-where" data-where hidden>
      <span data-icon="globe" /><span data-i18n="where.browser" /><span className="tm" hidden />
    </span>
  );
}

function Go() {
  return (
    <button className="go" type="button" data-bgo data-press data-press-scale="--press-chip" hidden>
      <span data-icon="play" /><span data-i18n="btn.go" />
    </button>
  );
}

function Done() {
  return (
    <button className="go pri" type="button" data-bdone data-press data-press-scale="--press-chip">
      <span data-icon="check" /><span data-i18n="btn.done" />
    </button>
  );
}

function Ask() {
  return (
    <div className="ask-box" data-ask hidden>
      <div className="b-act" data-ask-act hidden><Done /></div>
      <form className="lg-ask" data-lform autoComplete="off" hidden>
        <p className="lg-q" data-lq />
        <input className="ui-field" type="text" data-lu data-i18n-ph="ask.user" data-i18n-label="ask.user" spellCheck={false} autoComplete="off" />
        <input className="ui-field" type="password" data-lp data-i18n-ph="ask.pass" data-i18n-label="ask.pass" spellCheck={false} autoComplete="new-password" />
        <div className="b-act">
          <button className="go" type="button" data-lcancel data-press data-press-scale="--press-chip"><span data-icon="close" /><span data-i18n="btn.cancel" /></button>
          <button className="go pri" type="submit" data-lsave data-press data-press-scale="--press-chip" aria-disabled="true"><span data-icon="check" /><span data-i18n="btn.save" /></button>
        </div>
      </form>
    </div>
  );
}

export function MainApp() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => startMain(root.current!), []);
  return (
    <div className="shell" ref={root}>
      <div className="res res-a">
        <div className="orb-wrap">
          <button className="b-orb" type="button" data-orb data-press data-press-scale="--press-orb" data-tip-side="left"
            data-i18n-label="orb.talk"><canvas data-cv /></button>
        </div>
        <div className="co-above">
          <div className="co-tools" hidden>
            {/* 画面に描き込む（Step 4）。人が白紙から「この画面のここを見て」と描き始める入口。押すとデスクトップにパレットを開く */}
            <button className="ui-btn co-tool" type="button" data-board data-icon="pencil" data-i18n-label="btn.board" data-tip data-tip-side="left" />
            <button className="ui-btn co-tool" type="button" data-settings data-icon="settings" data-i18n-label="btn.settings" data-tip data-tip-side="left" />
            <button className="ui-btn co-tool" type="button" data-char role="switch" aria-checked="true" data-icon="power" data-i18n-label="char.sleep" data-tip data-tip-side="left" />
          </div>
          <button className="rec-badge co-rec" type="button" data-recbadge data-press data-press-scale="--press-chip" data-tip data-tip-side="left" hidden />
        </div>
        <div className="co-col">
          <div className="b-toast" data-toast role="status" hidden>
            <span className="count"><span data-icon="cursor" /></span>
            <span className="txt"><span className="t1" data-t1 data-i18n="toast.borrow" /><span className="t2" data-t2 data-i18n="toast.borrow.sub" /></span>
            {/* 知らせの ■ は Esc でも止まる（借りる知らせが出ている間だけ、本体が Esc を受ける） */}
            <button className="ui-btn" type="button" data-toast-stop data-variant="ai" data-size="sm" data-icon="stop" data-i18n-label="btn.stop" data-kbd="kbd.esc" data-tip data-tip-side="top" />
          </div>
          <div className="bubble" data-bubble hidden>
            {/* 札と経過時間・■（作業中）か［続ける］（止めた後） */}
            <div className="bub-row" data-brow hidden>
              <span className="bw"><Where /></span>
              <span className="bslot" data-bslot>
                <button className="ui-btn" type="button" data-bstop data-variant="ai" data-size="sm" data-icon="stop" data-i18n-label="btn.stop" data-kbd="kbd.stop" data-tip hidden />
                <Go />
              </span>
            </div>
            {/* 頼みの行（青）。頼みで送った絵の縮み絵を左に置く（承認済みモック 05-annotation） */}
            <div className="req-line"><span className="atts" data-ratt /><p className="p-req" data-req-p hidden /></div>
            {/* 聞き取りの窓（2 行に固定。承認済み 2026-12-20 の「吹き出しの枠を動かさない」） */}
            <div className="listen-win" data-lwin hidden>
              <span className="atts" data-batt />
              <p className="b-caption" data-lcap aria-hidden="true" />
            </div>
            {/* 返事の窓（4 行に固定。話した文を積み上げ、中でスクロールする） */}
            <div className="ai-win" data-awin hidden>
              <p className="b-caption" data-cap aria-hidden="true" />
            </div>
            <Ask />
          </div>
          <span className="up-slot" data-up hidden />
          <div className="p-comments" hidden>
            <button type="button" className="go" data-count data-press data-press-scale="--press-chip" aria-expanded="false" hidden>
              <span data-icon="comment" /><span data-total />
            </button>
            <div className="preview-list" hidden><MainNotes /></div>
          </div>
          <form className="co-comp b-composer ui-shine" hidden data-comp autoComplete="off">
            <button className="ui-btn mic" type="button" data-mic data-icon="mic" data-i18n-label="btn.mic" data-kbd="kbd.mic" data-tip
              aria-pressed="false" data-toggle="danger" />
            <span className="inp">
              <input type="text" data-inp data-i18n-label="composer.ph" enterKeyHint="send" />
              <span className="ph" aria-hidden="true"><span data-i18n="composer.ph" /></span>
            </span>
            <span className="send-slot" data-slot>
              <button className="ui-btn" type="submit" data-send data-variant="pri" data-icon="send" data-i18n-label="btn.send" data-kbd="kbd.send" data-tip hidden />
            </span>
          </form>
        </div>
      </div>
      {/* 一時的に隠したときに画面の端に残すタブ（承認済み 2026-12-18 の .etab）。押すと星が戻る。
          data-press を付けて ui.mount の bind 対象にし、ホバーの拡大（--h）と焦点の輪（--f）を動かす */}
      <button className="etab" type="button" data-etab data-i18n-label="orb.show" data-press data-press-scale="--press-chip" data-tip data-tip-side="left" hidden><span data-icon="sparkle" /></button>
      <p className="sr" data-live aria-live="polite" />
      {/* 返事の本文（字幕は aria-hidden なので、本文はここから読み上げる） */}
      <p className="sr" data-live-cap aria-live="polite" />
    </div>
  );
}
