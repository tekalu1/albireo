const isMac = (platform: string) => platform === 'darwin' || platform === 'mac';
const runtimePlatform = () => (globalThis as { process?: { platform?: string } }).process?.platform ?? 'win32';

export const stopShortcut = (platform: string = runtimePlatform()) =>
  isMac(platform) ? 'Control+Alt+Backspace' : 'Control+Alt+Escape';

const KEY_LABELS: Record<string, [string, string]> = {
  Control: ['Ctrl', 'Control'],
  Alt: ['Alt', 'Option'],
  Escape: ['Esc', 'Esc'],
  Backspace: ['Backspace', 'Delete'],
};

export const stopShortcutLabel = (platform: string = runtimePlatform()) => {
  const mac = isMac(platform);
  return stopShortcut(platform)
    .split('+')
    .map((key) => KEY_LABELS[key]?.[mac ? 1 : 0] ?? key)
    .join('+');
};
