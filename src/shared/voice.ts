// 単位 D（声）の型と IPC。持ち主：単位 D。
// マイク → 文字起こし → agent:send（via: 'voice'）、返事 → 読み上げ → キャラの口（voice:level）。

export type VoiceInvoke = {
  /** マイクの ON/OFF（メインの画面のマイクボタン。既定 ON） */
  'voice:setMic': { req: { on: boolean }; res: void };
  /** 読み上げを止める（話している途中で人が話しかけた・止めるを押した） */
  'voice:stopSpeaking': { req: void; res: void };
  'voice:status': { req: void; res: { micOn: boolean; sttReady: boolean; ttsReady: boolean } };
};

export type VoiceEvents = {
  /** 再生中の音量 0〜1（キャラの setLevel） */
  'voice:level': { level: number };
  /** マイクの音量 0〜1（キャラの setMic） */
  'voice:mic': { level: number };
  /** 文字起こしの途中経過と確定（字幕の人の側） */
  'voice:transcript': { text: string; final: boolean };
  /** 読み上げている文と単語の位置（字幕の AI の側） */
  'voice:speaking': { text: string; wordIndex?: number; done?: boolean };
};
