import { describe, expect, it } from 'vitest';
import { isAllowedChannel } from '@shared/ipc';

describe('IPC のチャンネルの絞り', () => {
  it('決めた頭だけを通す', () => {
    expect(isAllowedChannel('agent:send')).toBe(true);
    expect(isAllowedChannel('secrets:list')).toBe(true);
    expect(isAllowedChannel('win:setMainMode')).toBe(true);
    expect(isAllowedChannel('update:check')).toBe(true);
    expect(isAllowedChannel('shell:exec')).toBe(false);
    expect(isAllowedChannel('agentsend')).toBe(false);
  });
});
