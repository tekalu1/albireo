// プレビューのページ（ContentPage.tsx）：読み込みに失敗したら、開き直さずにその場でやり直せる
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const bridge = vi.hoisted(() => ({
  api: vi.fn(),
  initializeEnv: vi.fn(),
  text: vi.fn((key: string) => key),
  reportPageState: vi.fn(),
  reportPageView: vi.fn(),
  sendWindowAction: vi.fn(),
  date: vi.fn(() => ''),
  size: vi.fn(() => ''),
  watchWindow: vi.fn(() => () => {}),
  previewWindow: vi.fn(() => null),
  query: new URLSearchParams('path=c1'),
}));

vi.mock('../../src/pleiad/web/pages/bridge.mjs', () => bridge);
vi.mock('../../src/pleiad/web/i18n.mjs', () => ({ t: (key: string) => key }));
vi.mock('../../src/pleiad/web/file-preview-content.mjs', () => ({ markdownContent: vi.fn(), parseTable: vi.fn() }));
vi.mock('../../src/pleiad/web/pages/media.mjs', () => ({ readPdf: vi.fn() }));
vi.mock('../../src/pleiad/web/ui/preview/kinds', () => ({ kindOf: () => 'text' }));
vi.mock('../../src/pleiad/web/ui/preview/Preview', () => ({ Preview: () => createElement('div', { 'data-testid': 'preview' }) }));
vi.mock('../../src/pleiad/web/ui/read-only-pages/Media', () => ({ HtmlFrame: () => null }));
vi.mock('../../src/renderer/pleiad-adapter/AiLayer', () => ({ AiLayer: () => null }));

const { ContentPage } = await import('../../src/renderer/pleiad-adapter/ContentPage');

const content = {
  id: 'c1', name: 'a.txt', title: 'a.txt', coarse: 'text', what: 'doc', n: 1, time: '', fetchedAt: 0, size: 1, text: 'hello', version: 1,
};

beforeEach(() => {
  bridge.api.mockReset();
  bridge.initializeEnv.mockReset();
  bridge.initializeEnv.mockResolvedValue({});
  bridge.text.mockClear();
  bridge.reportPageState.mockClear();
  vi.stubGlobal('BroadcastChannel', class {
    onmessage: unknown = null;
    postMessage() {}
    close() {}
    addEventListener() {}
    removeEventListener() {}
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('ページの中身を読めなかったら、その場でやり直せる', async () => {
  bridge.api.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce(content);
  const container = document.createElement('div');
  document.body.append(container);
  render(createElement(ContentPage, { container }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('errors.read-failed')).toBeTruthy();
  expect(bridge.api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'reload' }));
  expect(await screen.findByTestId('preview')).toBeTruthy();
  expect(bridge.api).toHaveBeenCalledTimes(2);
  container.remove();
});

it('準備に失敗したときも、その場でやり直せる', async () => {
  bridge.initializeEnv.mockRejectedValueOnce(new Error('env failed')).mockResolvedValueOnce({});
  bridge.api.mockResolvedValue(content);
  const container = document.createElement('div');
  document.body.append(container);
  render(createElement(ContentPage, { container }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'reload' }));
  expect(await screen.findByTestId('preview')).toBeTruthy();
  expect(bridge.initializeEnv).toHaveBeenCalledTimes(2);
  expect(bridge.api).toHaveBeenCalledTimes(1);
  container.remove();
});
