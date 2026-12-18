// 単位 F（設定とオンボーディング）の型と IPC。持ち主：単位 F（保存の仕組み src/main/store/ は親が作った形を F が育てる）。
// 設定は 5 つの節だけ：通話・接続先（API キー）・操作の権限・秘密情報・キャラクター。
// 許可モードは常に全許可（選ぶ設定は作らない）。

import type { AgentProfile } from './agent';

export type Lang = 'ja' | 'en';
export type Theme = 'dark' | 'light' | 'system';
export type ContextSource = 'claude' | 'codex';

/** キャラの見た目（3 色。O-14） */
/** 振り分けの段（軽い仕事・ふつうの仕事・重い仕事）。PC 操作の段は固定 */
export type Tier = 'light' | 'normal' | 'heavy';

export type Look = 'gold' | 'plat' | 'amber';
/** キャラの声の型（3 つ。D が読み上げの声に当てる） */
export type VoiceKind = 'soft' | 'calm' | 'crisp';

/** オンボーディングの途中のページ。起動し直しても続きから進める（settings.json に残す） */
export type OnboardingStep = 'agent' | 'char' | 'trust';
export interface OnboardingProgress {
  /** 止まったページ */
  step: OnboardingStep;
  /** 開いたことのあるページ */
  seen: OnboardingStep[];
  /** つながった組（"エージェント:接続先"。例 cc:an・cx:CUSTOM_API_KEY_AB12） */
  agents: string[];
  /** アカウントが止まっている組（キー → 理由） */
  stopped?: Record<string, 'billing' | 'payment' | 'plan' | 'ended'>;
  /** 旧い形の Fireworks の組の状態（done = つながった、stopped = アカウント停止中） */
  first?: 'done' | 'stopped';
  issue?: 'billing' | 'payment' | 'plan' | 'ended';
  name?: string;
  voice?: VoiceKind;
  look?: Look;
}

export interface Settings {
  version: 1;
  lang: Lang;
  theme: Theme;
  /** 状態の変わり目の小さな音（Q-05 既定 ON） */
  sound: boolean;
  onboarded: boolean;
  /** オンボーディングの途中の進み具合（終わっていなければ続きから） */
  onboarding?: OnboardingProgress;
  call: {
    micOnAtStart: boolean;
    /**
     * 文字起こし（既定は Pleiad の通話と同じ。plan.md）
     * auto = NVIDIA の GPU があれば Cohere Transcribe 2（speech.cpp）、無ければ Nano（sherpa-onnx int4）
     */
    stt: 'auto' | 'cohere-gpu' | 'cohere-nano';
    /** 読み上げ（既定は Pleiad の通話と同じ Supertonic-3 int8・sherpa-onnx） */
    tts: 'supertonic';
    voiceId?: string;
    /** マイク・スピーカーの機器（navigator.mediaDevices の deviceId。空なら既定の機器） */
    micId?: string;
    speakerId?: string;
    /** 話す速さ */
    speed: 'slow' | 'mid' | 'fast';
    /** 話している途中で人が話したら止める（割り込み） */
    barge: boolean;
    /** 議事録（Issue #12）。無ければ NOTES_DEFAULTS */
    notes?: NotesSettings;
  };
  /** 並び順が優先の順。level が段（1 軽い・2 ふつう・3 重い） */
  agents: AgentProfile[];
  /** 振り分け：使った量（%）がこれを超えた候補は飛ばして次へ */
  routing: {
    skipAt: number;
    /**
     * 仕事ごとに分ける（既定は分けない）。分けないときは list の 1 つの並びを、どの仕事にも PC 操作にも使う。
     * 分けるときだけ tiers・pc を使う。OFF に戻しても tiers・pc は消さない
     */
    split?: boolean;
    /** 分けないときの並び（AgentProfile の id。上から順に試す）。無ければ agents の順 */
    list?: string[];
    /** 段ごとの候補の順（AgentProfile の id。上から順に試す）。split のときだけ使う */
    tiers?: Record<Tier, string[]>;
    /** PC 操作の段の候補の順（AgentProfile の id）。split のときだけ使う */
    pc?: string[];
  };
  /** 指示と Skill の読み方（Claude Code と同じ／Codex と同じ。既定は Claude Code） */
  contextSource: ContextSource;
  /** AI が移った作業場所。無ければ userData/agent-work */
  workspace?: { path?: string };
  permissions: {
    /** 操作は常に全許可。人が選べるのは「本物のマウスを借りてよいか」だけ（設定のモック） */
    borrowMouse: boolean;
  };
  character: {
    name: string;
    look: Look;
    voice: VoiceKind;
    /** 話し方 */
    persona: 'polite' | 'casual' | 'short';
    /** 話し方のメモ（人が書く。B がシステムの指示に足す） */
    note: string;
    /** 星の大きさ */
    size: 's' | 'm' | 'l';
    /** 動きを減らす（待機中の小さな動きと瞬きを控える。OS の「視差効果を減らす」も同じ扱い） */
    reduceMotion: boolean;
  };
  /**
   * 星を置いた場所（承認済み 2026-12-18。最後の 1 つだけ）。display は画面の id、corner は近い角、dx・dy はその角から星までの距離（DIP）。
   * 無ければ主の画面の右下の定位置
   */
  place?: { display: number; corner: 'tl' | 'tr' | 'bl' | 'br'; dx: number; dy: number };
}

/** 秘密の名前。値は src/main/store/secrets.ts が safeStorage で暗号化して持つ。レンダラーには値を返さない */
export type SecretName = 'FIREWORKS_API_KEY' | 'ANTHROPIC_API_KEY' | 'OPENROUTER_API_KEY' | 'OPENAI_API_KEY' | (string & {});

export interface SecretMeta {
  /** 名前だけ。値も、値の一部（末尾の字）も返さない */
  name: string;
  updatedAt: number;
  /** ログイン情報のときのユーザー名（名前は `login:<サイト>`） */
  user?: string;
  /** ログイン情報を AI が最後に入れた時刻（fill_secret。承認済み 2026-12-17 の 03-login の「最後の入力」） */
  usedAt?: number;
}

/** 鍵を試した結果。error は key（鍵が違う）・model（モデルが使えない）・net（つながらない） */
export interface KeyTestResult {
  ok: boolean;
  ms?: number;
  error?: 'key' | 'model' | 'net';
  /** アカウントの停止の種類（接続先の応答の状態と本文から。モデルを断られただけのときは無し） */
  issue?: 'billing' | 'payment' | 'plan' | 'ended';
  /** 人に見せない細かい理由（記録用。鍵の値は入れない） */
  detail?: string;
}

export interface EnvInfo {
  /** process.platform（win32・darwin・linux） */
  platform: string;
  /** NVIDIA の GPU があるか（Windows の文字起こしの既定を決める） */
  gpu: boolean;
  /** Cohere Transcribe 2.0 を GPU で動かせるか（Windows は NVIDIA、Mac は Apple Silicon の Metal） */
  sttGpu: boolean;
}

export type MacPerm = 'acc' | 'scr' | 'mic';

export type SettingsInvoke = {
  'settings:get': { req: void; res: Settings };
  'settings:set': { req: Partial<Settings>; res: Settings };
  'settings:env': { req: void; res: EnvInfo };
  /** Mac の許可（アクセシビリティ・画面収録・マイク）。Mac 以外はすべて true */
  'settings:macPerms': { req: void; res: Record<MacPerm, boolean> };
  'settings:openMacPerm': { req: { k: MacPerm }; res: void };
  /** 設定の窓の高さを、板の中身に要る高さ（影の余白を含む）に合わせる。上限は画面とパネルで決まる。inner は今の innerHeight */
  'settings:fit': { req: { height: number; inner: number }; res: void };
  'secrets:list': { req: void; res: SecretMeta[] };
  'secrets:set': { req: { name: SecretName; value: string; user?: string }; res: void };
  'secrets:delete': { req: { name: SecretName }; res: void };
  /**
   * 鍵を試す。value があればその値で（保存の前に確かめる）、無ければ保存した値で。
   * model を渡すと、そのモデルが使えるかも確かめる
   */
  'secrets:test': { req: { name: SecretName; value?: string; model?: string }; res: KeyTestResult };
};

export type SettingsEvents = {
  'settings:changed': Settings;
  'secrets:changed': SecretMeta[];
};

/** 議事録の設定（通話の中の「議事録」の節） */
export interface NotesSettings {
  /** PC の音（相手の声）も録る */
  system: boolean;
  /** 議事録に使うマイク（空なら通話のマイク） */
  micId?: string;
  /** 止めたら要約を作る（文字の入った行が 1 つも無いときだけ作らない） */
  summary: boolean;
  /** 話者を分ける（声紋のモデルはこの PC の中で動く） */
  split: boolean;
}

export const NOTES_DEFAULTS: NotesSettings = { system: true, summary: true, split: true };
export const notesSettings = (s: Pick<Settings, 'call'>): NotesSettings => ({ ...NOTES_DEFAULTS, ...(s.call.notes ?? {}) });
