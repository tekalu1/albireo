// 単位 D（声）の型と IPC。持ち主：単位 D。
// マイク → 文字起こし → agent:send（via: 'voice'）、返事 → 読み上げ → キャラの口（voice:level）。

import type { Settings, VoiceKind } from './settings';
import type { SpeechTone } from './speech-tone';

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

/** 自分の声を覚えているか（設定の「声を覚え直す」の行のサブテキスト） */
export type VoiceProfileStatus = { registered: boolean; at?: number };
/** 声を覚えた結果。short＝声が短い・取れない、model＝部品が使えない、storage＝この PC に安全に保存できない */
export type VoiceEnrollResult = { ok: true } | { ok: false; reason: 'short' | 'model' | 'storage' | 'busy' };

export type VoiceInvoke = {
  /** 自分の声を覚えているか */
  'voice:profile': { req: void; res: VoiceProfileStatus };
  /** 声を覚え始める。通話のマイクを止め、特徴の部品を用意する（初回はモデルを取る） */
  'voice:enrollBegin': { req: void; res: { ok: boolean; reason?: 'busy' | 'model' } };
  /** 読み上げた文ごとの音（16 kHz、16 bit、モノラル）から声を覚える。音は保存しない */
  'voice:enrollEnd': { req: { samples: Uint8Array[] }; res: VoiceEnrollResult };
  /** 覚えるのをやめる（前に覚えた声はそのまま） */
  'voice:enrollCancel': { req: void; res: void };
  /** 覚えた声を消す */
  'voice:forget': { req: void; res: VoiceProfileStatus };
  /** 初回設定でもマイクを開かず、保存前の選択で見本を合成する。24 kHz、16 bit、モノラル。 */
  'voice:preview': { req: VoicePreview; res: Uint8Array | null };
  'voice:previewEnd': { req: void; res: void };
  'voice:sync': { req: { off: boolean }; res: void };
  'voice:input': { req: { epoch: number; rms: number; frames: Uint8Array[] }; res: void };
  'voice:output': { req: { id: number; level: number; wordIndex?: number; done?: boolean }; res: void };
  /** マイクの取り込みの状態。active=false のときは開けなかった理由（denied・no-device・busy・unavailable・ended＝途中で切れて開き直せない） */
  'voice:device': { req: { epoch: number; active: boolean; reason?: 'denied' | 'no-device' | 'busy' | 'unavailable' | 'ended' }; res: void };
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
  /** 覚えた声が変わった */
  'voice:profile': VoiceProfileStatus;
  /**
   * 人が話し終えてから送るまでの区切り待ちの進み（0〜1。12 時から時計回りに伸びる星の外周の弧）。
   * 待っていない（話している・言いよどみだけ・送った・捨てた）ときは null。値が変わったときだけ流す（多くて TURN_TICK_MS ごと）
   */
  'voice:turn': { progress: number | null };
  /** 読み上げている文と単語の位置（字幕の AI の側）。tone はその文の調子（AI が文の頭に付けた印。無ければ normal。@shared/speech-tone） */
  'voice:speaking': { text: string; wordIndex?: number; done?: boolean; tone?: SpeechTone };
};
