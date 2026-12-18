import { expect, it } from 'vitest';
import { isSleepCommand } from '../../../src/main/voice/sleep-command.mjs';

it.each([
  '休んで', '休んで。', '休んでください', '休んで下さい', '休んでね', 'やすんで',
  'おやすみ', 'おやすみなさい', 'おやすみね', 'お休み', 'お休みなさい', 'おやすみー',
  '寝て', '寝て。', '寝てください', '眠って', 'スリープ',
  'さようなら', 'さよなら', 'バイバイ', 'またね', 'もういい', 'もういいよ', 'おしまい',
  'goodbye', 'Good bye', 'Good-bye', 'bye', 'Bye-bye', 'good night', 'Good night!', 'go to sleep',
])('発話全体が休む言葉なら休ませる (%s)', text => {
  expect(isSleepCommand(text)).toBe(true);
});

it.each([
  '休んでから出かける', '休んで、あとで', 'ちょっと休んで', 'おやすみモードにして',
  '寝てる', 'スリープを解除して', 'またねと言って', 'もういいかな',
  'ありがとう', 'ストップ', '止めて', 'キャンセル', '以上', '終わり', '終わった',
  'sleep', 'good night everyone', 'bye bye now', '', '   ',
])('文の一部や別の言葉は休ませない (%s)', text => {
  expect(isSleepCommand(text)).toBe(false);
});
