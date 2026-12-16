// 画面の言葉の辞書。日本語が正本、英語はその訳。画面の文字はここを通す（data-i18n / data-i18n-label / data-i18n-ph）。
// 後の子は Albireo.i18n.add({ ja: {...}, en: {...} }) で足す。キーは「場所.意味」。
(function () {
  const dict = {
    ja: {
      "app.name": "Albireo",
      "composer.ph": "Albireo に話しかける",
      "composer.ph.listening": "聞いています…",
      "btn.mic": "マイクをミュート",
      "btn.mic.on": "マイクをオンにする",
      "btn.settings": "設定",
      "btn.send": "送る",
      "btn.stop": "止める",
      "btn.close": "閉じる",
      "btn.pin": "手前に固定",
      "btn.min": "小さくする",
      "btn.open": "ブラウザーで開く",
      "char.sleep": "Albireo を休ませる",
      "char.wake": "Albireo を起こす",
      "orb.open": "Albireo を開く",
      "orb.close": "小さくする",
      "status.on": "待機中",
      "status.off": "休んでいます",
      "status.listening": "聞いています",
      "status.thinking": "考えています",
      "status.speaking": "話しています",
      "status.operating": "操作しています",
      "status.muted": "マイクはミュート中",
      "where.browser": "ブラウザー（裏で）",
      "where.app": "カレンダー",
      "where.mouse": "マウスを借りています",
      "tag.ai": "Albireo",
      "toast.borrow": "マウスを少し借ります",
      "toast.borrow.sub": "動かすと、すぐ返します",
      "toast.back": "マウスを返しました",
      "win.booking": "会議室の予約",
      "win.url": "rooms.example.com/booking",
      "kbd.mic": "Ctrl M",
      "kbd.send": "Enter",
      "set.call": "通話",
      "set.call.sub": "声とマイク",
      "set.conn": "接続先",
      "set.conn.sub": "API キー",
      "set.perm": "操作の権限",
      "set.perm.sub": "どこまで任せるか",
      "set.secret": "秘密情報",
      "set.secret.sub": "鍵とログイン",
      "set.char": "Albireo",
      "set.char.sub": "名前・声・見た目",
      "theme.dark": "ダーク",
      "theme.light": "ライト",
    },
    en: {
      "app.name": "Albireo",
      "composer.ph": "Talk to Albireo",
      "composer.ph.listening": "Listening…",
      "btn.mic": "Mute microphone",
      "btn.mic.on": "Unmute microphone",
      "btn.settings": "Settings",
      "btn.send": "Send",
      "btn.stop": "Stop",
      "btn.close": "Close",
      "btn.pin": "Keep on top",
      "btn.min": "Minimize",
      "btn.open": "Open in browser",
      "char.sleep": "Let Albireo rest",
      "char.wake": "Wake Albireo",
      "orb.open": "Open Albireo",
      "orb.close": "Minimize",
      "status.on": "Ready",
      "status.off": "Resting",
      "status.listening": "Listening",
      "status.thinking": "Thinking",
      "status.speaking": "Speaking",
      "status.operating": "Working on your PC",
      "status.muted": "Microphone muted",
      "where.browser": "Browser (background)",
      "where.app": "Calendar",
      "where.mouse": "Borrowing your mouse",
      "tag.ai": "Albireo",
      "toast.borrow": "Borrowing your mouse for a moment",
      "toast.borrow.sub": "Move it and I'll stop right away",
      "toast.back": "Mouse is all yours",
      "win.booking": "Room booking",
      "win.url": "rooms.example.com/booking",
      "kbd.mic": "Ctrl M",
      "kbd.send": "Enter",
      "set.call": "Call",
      "set.call.sub": "Voice and microphone",
      "set.conn": "Connections",
      "set.conn.sub": "API keys",
      "set.perm": "Permissions",
      "set.perm.sub": "What Albireo may do",
      "set.secret": "Secrets",
      "set.secret.sub": "Keys and sign-ins",
      "set.char": "Albireo",
      "set.char.sub": "Name, voice and look",
      "theme.dark": "Dark",
      "theme.light": "Light",
    },
  };
  const params = new URLSearchParams(location.search);
  let lang = params.get("lang") || localStorage.getItem("albireo.lang") || "ja";
  if (!dict[lang]) lang = "ja";
  document.documentElement.lang = lang;

  function t(key) {
    const v = (dict[lang] && dict[lang][key]) ?? dict.ja[key];
    if (v === undefined) { console.warn("i18n: キーが無い", key); return key; }
    return v;
  }
  function apply(root = document) {
    root.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll("[data-i18n-label]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.i18nLabel)); });
    root.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.setAttribute("placeholder", t(el.dataset.i18nPh)); });
  }
  function setLang(l) {
    if (!dict[l]) return;
    lang = l; localStorage.setItem("albireo.lang", l); document.documentElement.lang = l;
    apply(); dispatchEvent(new CustomEvent("albireo:lang", { detail: l }));
  }
  function add(more) { for (const l of Object.keys(more)) dict[l] = Object.assign(dict[l] || {}, more[l]); }
  window.Albireo = Object.assign(window.Albireo || {}, { i18n: { t, apply, setLang, add, dict, get lang() { return lang; } } });
})();
