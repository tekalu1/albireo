// 案 A：角の星（orb）・横の吹き出し・押すと開くメインの画面（panel）・借りる知らせ。持ち主：単位 A。
// 見た目と動きの正は mockups/main/desk.html（?layout=a）と main.html。React は形を 1 回描くだけで、
// 動き・状態は controller.ts が DOM を直に動かす（モックと同じ書き方で、ばねと字幕をそのまま写すため）。
// 止める仕組み（■・［続ける］・経過時間・次の区切りで渡す行）は承認済みのモック docs/mockups/stop.html（2026-12-17）の ToBe。
import { useEffect, useRef } from 'react';
import { MainNotes } from '../pleiad-adapter/MainNotes';
import { startMain } from './controller';

/** 場所の札（アイコン・名前・経過時間）。中身は controller.ts が替える */
function Where(props: { attr: 'data-where' | 'data-where-p' }) {
  return (
    <span className="b-where" {...{ [props.attr]: '' }} hidden>
      <span data-icon="globe" /><span data-i18n="where.browser" /><span className="tm" hidden />
    </span>
  );
}

/** ［続ける］（Pleiad の再開）。吹き出しは小さく、入力欄は送るボタンと同じ高さ（pri） */
function Go(props: { attr: 'data-go' | 'data-bgo'; pri?: boolean }) {
  return (
    <button className={props.pri ? 'go pri' : 'go'} type="button" {...{ [props.attr]: '' }} data-press data-press-scale="--press-chip" hidden>
      <span data-icon="play" /><span data-i18n="btn.go" />
    </button>
  );
}

/** ［終わった］（ロボットの確認を人に渡している間。承認済み 2026-12-17 の 04-captcha。入力欄の［続ける］と同じ .go.pri） */
function Done(props: { attr: 'data-done' | 'data-bdone' }) {
  return (
    <button className="go pri" type="button" {...{ [props.attr]: '' }} data-press data-press-scale="--press-chip" hidden>
      <span data-icon="check" /><span data-i18n="btn.done" />
    </button>
  );
}

/**
 * 人に頼む欄（吹き出し・パネルの中。承認済み 2026-12-17 の 03-login・04-captcha）。
 * ロボットの確認は［終わった］の行だけ（字幕は AI の頼みの一文）。ログインは頼む文・ユーザー名・パスワード・［やめる］［保存］
 */
function Ask(props: { attr: 'data-ask' | 'data-ask-p' }) {
  return (
    <div className="ask-box" {...{ [props.attr]: '' }} hidden>
      {props.attr === 'data-ask' && <div className="b-act" data-ask-act hidden><Done attr="data-bdone" /></div>}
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

/** 足した頼みの「次の区切りで渡します」（Pleiad の chat.delivery.pending） */
function Steer(props: { attr: 'data-steer' | 'data-bsteer' }) {
  return (
    <p className="steer" {...{ [props.attr]: '' }} hidden>
      <span data-icon="u-spin" /><span data-i18n="steer.pending" />
    </p>
  );
}

export function MainApp() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => startMain(root.current!), []);
  return (
    <div className="shell" ref={root} data-mode="orb">
      <div className="res res-a">
        <div className="bubble" data-bubble hidden>
          {/* 札と経過時間・■（作業中）か［続ける］（止めた後） */}
          <div className="bub-row" data-brow hidden>
            <span className="bw"><Where attr="data-where" /></span>
            <span className="bslot" data-bslot>
              <button className="ui-btn" type="button" data-bstop data-variant="ai" data-size="sm" data-icon="stop" data-i18n-label="btn.stop" data-kbd="kbd.stop" data-tip hidden />
              <Go attr="data-bgo" />
            </span>
          </div>
          {/* 人の頼みの字幕の左に、その頼みで送った絵の縮み絵（承認済みモック 05-annotation） */}
          <div className="cap-line">
            <span className="atts" data-batt />
            <p className="b-caption" data-cap aria-hidden="true" />
          </div>
          <Ask attr="data-ask" />
          <Steer attr="data-bsteer" />
        </div>
        {/* 星へドロップした添付の惑星（承認済み 2026-12-19）。星の周りを傾いた楕円の軌道で回る。中身は controller が作る */}
        <div className="orbit" data-orbit hidden>
          <span className="orbit-ring" data-orbit-ring />
          <div className="orbit-items" data-orbit-items />
        </div>
        <button className="b-orb" type="button" data-orb data-press data-press-scale="--press-orb" data-tip data-tip-side="left"
          data-i18n-label="orb.open"><canvas data-cv /></button>
        {/* 議事録の録音中の印（Issue #12）。押すとノートの窓を開く。中身は notes-bar.ts */}
        <button className="rec-badge" type="button" data-recbadge data-press data-press-scale="--press-chip" data-tip data-tip-side="left" hidden />
        <section className="panel" data-panel hidden>
          <header>
            <span className="mark" data-i18n="app.name" />
            {/* 更新の知らせ（モック mockups/update の .up-slot）。準備できたときだけ［再起動して更新］が入る */}
            <span className="up-slot" data-up />
            {/* ピン留め（承認済み 2026-12-18。ノートの窓のピンと同じ形）。押している間は、ほかのアプリを押しても畳まない */}
            <button className="ui-btn" type="button" data-pin data-act="pin" data-icon="pin" aria-pressed="false" data-i18n-label="btn.pin" data-tip data-tip-side="bottom" />
            <button className="ui-btn" type="button" data-settings data-icon="settings" data-i18n-label="btn.settings" data-tip data-tip-side="bottom" />
            <button className="ui-btn" type="button" data-min data-icon="chev-d" data-i18n-label="orb.close" data-tip data-tip-side="bottom" />
          </header>
          {/* 議事録の録音中の帯（Issue #12。モック albireo-notetaker-ux の .recbar）。中身は notes-bar.ts */}
          <div className="recbar" data-recbar role="status" hidden />
          <div className="mid">
            <canvas className="b-wave" data-wave aria-hidden="true" />
            {/* 星の周りを回る惑星（星へドロップした添付）は、パネルを開くとこの中へ移る（controller の setPanel） */}
            <div className="charwrap" data-charwrap>
              <button className="char" type="button" data-char role="switch" aria-checked="true" data-press data-press-scale="--press-stage"
                data-tip data-i18n-label="char.sleep"><canvas data-cv-p /></button>
            </div>
            <div className="where-slot"><Where attr="data-where-p" /></div>
            {/* 直前の 1 往復（人の頼みと AI の返事の全文）。次の頼みまで残し、長ければこの欄の中でスクロールする */}
            <div className="p-log" data-log>
              {/* 頼みの行。左に、その頼みで送った絵の縮み絵（承認済みモック 05-annotation） */}
              <div className="req-line">
                <span className="atts" data-ratt />
                <p className="p-req" data-req-p hidden />
              </div>
              <Steer attr="data-steer" />
              {/* 人の頼みを字幕に出している間は、字幕の左に縮み絵（AI が話すと頼みの行へ移る。承認済みモック 05-annotation） */}
              <div className="cap-line">
                <span className="atts" data-patt />
                <p className="b-caption" data-cap-p aria-hidden="true" />
              </div>
              <Ask attr="data-ask-p" />
            </div>
          </div>
          <footer>
            {/* プレビューで付けたコメントの束（Pleiad の CommentTray。入力欄の上） */}
            <div className="p-comments"><MainNotes /></div>
            {/* 星へドロップした添付（まだ送っていないもの）。× で外せる。中身は controller が作る */}
            <div className="pend" data-pend hidden />
            <form className="b-composer ui-shine" data-comp autoComplete="off">
              <button className="ui-btn mic" type="button" data-mic data-icon="mic" data-i18n-label="btn.mic" data-kbd="kbd.mic" data-tip
                aria-pressed="false" data-toggle="danger" />
              <input type="text" data-inp data-i18n-ph="composer.ph" data-i18n-label="composer.ph" enterKeyHint="send" />
              {/* 作業中は ■、打てば ■ と ↑。止めた後は［続ける］、打てば ↑（Pleiad の入力欄の中断・再開と同じ並び） */}
              <span className="send-slot" data-slot>
                <Done attr="data-done" />
                <button className="ui-btn" type="button" data-stop data-variant="ai" data-icon="stop" data-i18n-label="btn.stop" data-kbd="kbd.stop" data-tip hidden />
                <button className="ui-btn" type="submit" data-send data-variant="pri" data-icon="send" data-i18n-label="btn.send" data-kbd="kbd.send" data-tip hidden />
                <Go attr="data-go" pri />
              </span>
            </form>
          </footer>
        </section>
      </div>
      <div className="b-toast" data-toast role="status" hidden>
        <span className="count"><span data-icon="cursor" /></span>
        <span className="txt"><span className="t1" data-t1 data-i18n="toast.borrow" /><span className="t2" data-t2 data-i18n="toast.borrow.sub" /></span>
        {/* 知らせの ■ は Esc でも止まる（借りる知らせが出ている間だけ、本体が Esc を受ける） */}
        <button className="ui-btn" type="button" data-toast-stop data-variant="ai" data-size="sm" data-icon="stop" data-i18n-label="btn.stop" data-kbd="kbd.esc" data-tip data-tip-side="top" />
      </div>
      {/* 一時的に隠したときに画面の端に残すタブ（承認済み 2026-12-18 の .etab）。押すと星が戻る */}
      <button className="etab" type="button" data-etab data-i18n-label="orb.show" data-tip data-tip-side="left" hidden><span data-icon="sparkle" /></button>
      <p className="sr" data-live aria-live="polite" />
    </div>
  );
}
