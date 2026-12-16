// 単位 F（設定とオンボーディング）の型と IPC。持ち主：単位 F（保存の仕組み src/main/store/ は親が作った形を F が育てる）。
// 設定は 5 つの節だけ：通話・接続先（API キー）・操作の権限・秘密情報・キャラクター。
// 許可モードは常に全許可（選ぶ設定は作らない）。

import type { AgentProfile } from './agent';

export type Lang = 'ja' | 'en';
export type Theme = 'dark' | 'light' | 'system';

export interface Settings {
  version: 1;
  lang: Lang;
  theme: Theme;
  /** 状態の変わり目の小さな音（Q-05 既定 ON） */
  sound: boolean;
  onboarded: boolean;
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
  };
  agents: AgentProfile[];
  permissions: {
    /** 操作は常に全許可。人が選べるのは「本物のマウスを借りてよいか」だけ（設定のモック） */
    borrowMouse: boolean;
  };
  character: {
    name: string;
  };
}

/** 秘密の名前。値は src/main/store/secrets.ts が safeStorage で暗号化して持つ。レンダラーには値を返さない */
export type SecretName = 'FIREWORKS_API_KEY' | 'ANTHROPIC_API_KEY' | 'OPENROUTER_API_KEY' | (string & {});

export interface SecretMeta {
  name: string;
  /** 末尾 4 文字だけ（画面の確かめ用）。全体は返さない */
  hint: string;
  updatedAt: number;
}

export type SettingsInvoke = {
  'settings:get': { req: void; res: Settings };
  'settings:set': { req: Partial<Settings>; res: Settings };
  'secrets:list': { req: void; res: SecretMeta[] };
  'secrets:set': { req: { name: SecretName; value: string }; res: void };
  'secrets:delete': { req: { name: SecretName }; res: void };
};

export type SettingsEvents = {
  'settings:changed': Settings;
};
