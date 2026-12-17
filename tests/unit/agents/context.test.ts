// 履歴の返事に、その回に使った道具を添えてモデルへ渡す（実機で、道具を呼ばずに「閉じました」と返す形を履歴から写した）。
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@shared/agent';
import { conversation, withContext, type Turn } from '../../../src/main/agents/turn';

const msg = (role: 'user' | 'assistant', text: string, context?: string): ChatMessage =>
  ({ id: text, role, text, at: 0, ...(context ? { context } : {}) });

describe('履歴の道具の印', () => {
  it('返事の後ろに添える', () => {
    expect(withContext('開きました。', '[Tools used in this turn: open_application]'))
      .toBe('開きました。\n\n[Tools used in this turn: open_application]');
    expect(withContext('', '[No tools were used in this turn.]')).toBe('[No tools were used in this turn.]');
    expect(withContext('はい')).toBe('はい');
  });

  it('CLI の経路の会話の文にも入る', () => {
    const history = [msg('user', 'ペイント開いて'), msg('assistant', '開きました。', '[Tools used in this turn: open_application]'),
      msg('user', '閉じて')];
    const text = conversation({ history } as Turn);
    expect(text).toContain('Tools used in this turn: open_application');
    expect(text.endsWith('閉じて')).toBe(true);
  });
});
