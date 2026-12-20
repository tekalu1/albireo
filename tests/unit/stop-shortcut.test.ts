import { describe, expect, test } from 'vitest';
import { stopShortcut, stopShortcutLabel } from '../../src/shared/stop-shortcut';

describe('stopShortcutLabel', () => {
  test('matches the registered shortcut on macOS and Windows', () => {
    expect(stopShortcut('darwin')).toBe('Control+Alt+Backspace');
    expect(stopShortcutLabel('darwin')).toBe('Control+Option+Delete');
    expect(stopShortcutLabel('mac')).toBe('Control+Option+Delete');
    expect(stopShortcut('win32')).toBe('Control+Alt+Escape');
    expect(stopShortcutLabel('win32')).toBe('Ctrl+Alt+Esc');
  });
});
