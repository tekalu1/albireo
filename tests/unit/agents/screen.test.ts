import { beforeEach, expect, it, vi } from 'vitest';
import { afterAction, screenAction } from '../../../src/main/agents/screen';

const captureScreen = vi.hoisted(() => vi.fn());
vi.mock('../../../src/main/computer', () => ({ captureScreen }));
const signal = new AbortController().signal;
const text = { type: 'text' as const, text: 'ok' };
const image = { type: 'image' as const, mime: 'image/png', base64: 'YQ==' };
const earlier = { ...image, base64: 'Yg==' };

beforeEach(() => {
  captureScreen.mockReset().mockResolvedValue({ parts: [image] });
});

it.each(['computer_batch', 'left_click', 'left_click_drag', 'type', 'key', 'computer_click', 'computer_type', 'computer_paste'])(
  '%s の結果に操作後の画面を添える', async name => {
    expect(screenAction(name)).toBe(true);
    const result = await afterAction(name, { actions: [{ action: 'key' }] }, { parts: [text] }, signal, name);
    expect(result.parts).toEqual([text, image]);
    expect(captureScreen).toHaveBeenCalledOnce();
  });

it('単発の screenshot が文だけを返したら、撮影失敗の文を足さずに返す', async () => {
  const result = { parts: [text] };
  expect(await afterAction('screenshot', {}, result, signal, 'single')).toEqual(result);
  expect(captureScreen).not.toHaveBeenCalled();
});

it.each(['screenshot', 'zoom'])('最後が %s ならその画像だけを返す', async action => {
  const input = { actions: [{ action: 'left_click' }, { action }] };
  const result = await afterAction('computer_batch', input, { parts: [text, image] }, signal, action);
  expect(result.parts).toEqual([text, image]);
  expect(captureScreen).not.toHaveBeenCalled();
});

it('末尾の screenshot より前に一括操作が失敗したら、止まった画面を撮って返す', async () => {
  const input = { actions: [{ action: 'zoom' }, { action: 'left_click' }, { action: 'screenshot' }] };
  const error = { type: 'text' as const, text: 'left_click failed' };
  const result = await afterAction('computer_batch', input, { parts: [error, earlier], isError: true }, signal, 'stopped');
  expect(captureScreen).toHaveBeenCalledOnce();
  expect(result).toEqual({ parts: [error, image], isError: true });
});

it('途中の画像を最後の画面に替え、撮影失敗時にも途中の画像を返さない', async () => {
  const input = { actions: [{ action: 'zoom' }, { action: 'key' }] };
  const run = () => afterAction('computer_batch', input, { parts: [text, earlier] }, signal, 'batch');
  expect((await run()).parts).toEqual([text, image]);
  captureScreen.mockRejectedValueOnce(new Error());
  expect((await run()).parts).toEqual([text, { type: 'text', text: expect.stringContaining('Screen capture failed') }]);
});

it('操作が違っても同じ会話で同じ画面なら結果の文で知らせる', async () => {
  await afterAction('key', {}, { parts: [text] }, signal, 'same');
  const result = await afterAction('type', {}, { parts: [] }, signal, 'same');
  expect(result.parts).toContainEqual({ type: 'text', text: expect.stringContaining('Screen unchanged') });
});
