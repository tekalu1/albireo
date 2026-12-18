import { expect, it } from 'vitest';
import { isSleepCommand, sleepFarewell, sleepKind } from '../../../src/main/voice/sleep-command.mjs';

it.each([
  '休んで', '休んで。', '休んでください', '休んで下さい', '休んでね', 'やすんで',
  'おやすみ', 'おやすみなさい', 'おやすみね', 'お休み', 'お休みなさい', 'おやすみー',
  '寝て', '寝て。', '寝てください', '眠って', 'スリープ',
  'さようなら', 'さよなら', 'バイバイ', 'またね', 'じゃあね', 'もういい', 'もういいよ', 'もういいや', 'おしまい',
  'また明日', 'また明日ね', '今日はここまで', '今日はここまでにしよう', 'ここまでにしよう', 'ここまででいいよ',
  'もういいや、休んで', 'じゃあ、おやすみ', 'そろそろ寝て', 'じゃあバイバイ', 'ではさようなら',
  'goodbye', 'Good bye', 'Good-bye', 'bye', 'Bye-bye', 'good night', 'Good night!', 'go to sleep',
])('発話全体が休む言葉なら休ませる (%s)', text => {
  expect(isSleepCommand(text)).toBe(true);
});

it.each([
  '休んでから出かける', '休んで、あとで', 'ちょっと休んで', '休みたい', '休みたい。', '疲れたから寝る', 'おやすみモードにして',
  '寝てる', 'スリープを解除して', 'またねと言って', 'もういいかな', 'ここまで来て', '今日はここまで調べて',
  'ありがとう', 'ストップ', '止めて', 'キャンセル', '以上', '終わり', '終わった',
  'sleep', 'good night everyone', 'bye bye now', '', '   ',
])('文の一部や別の言葉は休ませない (%s)', text => {
  expect(isSleepCommand(text)).toBe(false);
});

it.each([
  ['休んで', 'rest'], ['おやすみなさい', 'rest'], ['寝てください', 'rest'], ['スリープ', 'rest'], ['もういいや、休んで', 'rest'],
  ['good night', 'rest'], ['go to sleep', 'rest'],
  ['バイバイ', 'bye'], ['さようなら', 'bye'], ['またね', 'bye'], ['もういいよ', 'bye'], ['おしまい', 'bye'],
  ['今日はここまで', 'bye'], ['また明日ね', 'bye'], ['goodbye', 'bye'], ['bye', 'bye'],
])('休む言葉の種類を分ける (%s → %s)', (text, kind) => {
  expect(sleepKind(text)).toBe(kind);
});

it('休む前に言うひとことを種類と言語で決める', () => {
  expect(sleepFarewell('rest', 'ja')).toBe('おやすみなさい');
  expect(sleepFarewell('bye', 'ja')).toBe('バイバイ');
  expect(sleepFarewell('rest', 'en')).toBe('Good night');
  expect(sleepFarewell('bye', 'en')).toBe('Bye');
});
