// PC 操作（ブラウザー・UIA/AX・座標とマウス）。持ち主：単位 C。
// 道具は src/main/tools/registry.ts の registerTool で登録する（名前は computer_* / browser_*）。
// OS ごとの差は platform/win32・platform/darwin に分ける（今日は win32 だけ動けばよい）。
import { handle } from '../ipc/handle';

export function registerComputer(): void {
  handle('computer:stop', () => { /* TODO(C): 進行中の操作を止め、借りたマウスを返す */ });
}
