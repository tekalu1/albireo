// 単位 D（声）の型と IPC。持ち主：単位 D。
// マイク → 文字起こし → agent:send（via: 'voice'）、返事 → 読み上げ → キャラの口（voice:level）。

import type { Settings, VoiceKind } from './settings';

/** 声で休ませるときの種類（rest＝休む・寝る、bye＝別れ・切り上げ）。休む前に返すひとことが変わる */
export type SleepKind = 'rest' | 'bye';

export interface VoicePreview {
  text: string;
  voice: VoiceKind;
  speed?: Settings['call']['speed'];
}

// 音声の窓専用。epoch は停止前の音が遅れて届いたときに捨てるための番号。
export type Playback =
  | { type: 'seg'; id: number; text: string; lang: 'ja' | 'en' }
  | { type: 'end' | 'fail'; id: number }
  | { type: 'chunk'; id: number; bytes: Uint8Array }
  | { type: 'hold'; on: boolean }
  | { type: 'cancel' };

export type VoiceInvoke = {
  /** 初回設定でもマイクを開かず、保存前の選択で見本を合成する。24 kHz、16 bit、モノラル。 */
  'voice:preview': { req: VoicePreview; res: Uint8Array | null };
  'voice:previewEnd': { req: void; res: void };
  'voice:sync': { req: { off: boolean }; res: void };
  'voice:input': { req: { epoch: number; rms: number; frames: Uint8Array[] }; res: void };
  'voice:output': { req: { id: number; level: number; wordIndex?: number; done?: boolean }; res: void };
  'voice:device': { req: { epoch: number; active: boolean }; res: void };
  /** マイクの ON/OFF（メインの画面のマイクボタン。既定 ON） */
  'voice:setMic': { req: { on: boolean }; res: void };
  /** 読み上げを止める（話している途中で人が話しかけた・止めるを押した） */
  'voice:stopSpeaking': { req: void; res: void };
  /** 決まった一文を読み上げる（人にログイン情報を頼む文。承認済み 2026-12-17 の 03-login の 03-4）。字幕は描く側が出さない */
  'voice:say': { req: { text: string }; res: void };
  'voice:status': { req: void; res: { micOn: boolean; capturing: boolean; sttReady: boolean; ttsReady: boolean } };
};

export type VoiceEvents = {
  'voice:capture': { epoch: number; enabled: boolean; micId?: string; speakerId?: string };
  'voice:play': Playback;
  'voice:issue': { key: string; percent?: number };
  /** 再生中の音量 0〜1（キャラの setLevel） */
  'voice:level': { level: number };
  /** マイクの音量 0〜1（キャラの setMic） */
  'voice:mic': { level: number };
  /** 文字起こしの途中経過と確定（字幕の人の側） */
  'voice:transcript': { text: string; final: boolean };
  /** 読み上げている文と単語の位置（字幕の AI の側） */
  'voice:speaking': { text: string; wordIndex?: number; done?: boolean };
};
