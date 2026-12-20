import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareVersions, displayVersion, isNewerVersion, parseVersion } from '../../../src/main/update/version';
import { restartCaption } from '../../../src/renderer/main/update-caption';
import { clearPending, EMPTY_UPDATE_STORE, readUpdateStore, rememberPending, resolveUpdated, writeUpdateStore, type UpdateStore } from '../../../src/main/update/store';
import { UPDATE_LABELS, updateMenuRows } from '../../../src/main/update/menu';
import { notesBetween, sanitizeRelease } from '../../../src/main/update/notes';
import { isDeveloperIdSigned, parsePublish, latestReleaseApiUrl, releaseNotesAssetUrl, releasesPageUrl, releaseTagPageUrl } from '../../../src/main/update/platform';
import type { UpdateState } from '@shared/update';

const state = (patch: Partial<UpdateState> = {}): UpdateState => ({
  phase: 'none', current: '0.4.2', version: null, percent: null, error: null,
  enabled: true, mode: 'auto', waiting: false, restarting: false, updated: null, ...patch,
});

describe('版の比べ方', () => {
  it('X.Y.Z と先頭の v・先行版を読む', () => {
    expect(parseVersion('v0.5.0')).toEqual({ nums: [0, 5, 0], pre: null });
    expect(parseVersion('0.2.0-beta.1')).toEqual({ nums: [0, 2, 0], pre: 'beta.1' });
    expect(parseVersion('1.2')).toBeNull();
    expect(displayVersion('v0.5.0')).toBe('0.5.0');
  });
  it('大小を比べる', () => {
    expect(compareVersions('0.5.0', '0.4.2')).toBeGreaterThan(0);
    expect(compareVersions('0.4.2', '0.4.2')).toBe(0);
    expect(compareVersions('0.4.1', '0.4.2')).toBeLessThan(0);
    expect(compareVersions('0.5.0', '0.5.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0-beta.2', '0.2.0-beta.1')).toBeGreaterThan(0);
    // 先行版の数字は数値として比べる（文字列比較だと beta.10 < beta.2 になる）
    expect(compareVersions('0.2.0-beta.10', '0.2.0-beta.2')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0-beta.2', '0.2.0-beta.10')).toBeLessThan(0);
    expect(compareVersions('0.2.0-beta.2', '0.2.0-beta.2')).toBe(0);
    // 同じ並びの短い方が古く、数字の識別子は文字の識別子より古い
    expect(compareVersions('0.2.0-beta', '0.2.0-beta.1')).toBeLessThan(0);
    expect(compareVersions('0.2.0-1', '0.2.0-alpha')).toBeLessThan(0);
    expect(compareVersions('0.2.0-alpha.1', '0.2.0-alpha.beta')).toBeLessThan(0);
    expect(compareVersions('x', '0.4.2')).toBeNull();
  });
  it('正式版のときは先行版を新しい版とみなさない（先行版のときだけ見る）', () => {
    expect(isNewerVersion('v0.5.0', '0.4.2')).toBe(true);
    expect(isNewerVersion('v0.4.2', '0.4.2')).toBe(false);
    expect(isNewerVersion('v0.4.1', '0.4.2')).toBe(false);
    expect(isNewerVersion('v0.6.0-beta.1', '0.4.2')).toBe(false);
    expect(isNewerVersion('v0.2.0-beta.2', '0.2.0-beta.1')).toBe(true);
    expect(isNewerVersion('v0.2.0-beta.10', 'v0.2.0-beta.2')).toBe(true);
    expect(isNewerVersion('v0.2.0-beta.2', 'v0.2.0-beta.10')).toBe(false);
    expect(isNewerVersion('nonsense', '0.4.2')).toBe(false);
  });
});

describe('更新後の字幕の覚え書き（update.json）', () => {
  it('書いて読める。壊れたファイルは空として読む', () => {
    const dir = mkdtempSync(join(tmpdir(), 'albireo-update-'));
    const p = join(dir, 'sub', 'update.json');
    expect(readUpdateStore(p)).toEqual(EMPTY_UPDATE_STORE);
    writeUpdateStore(p, { pending: '0.5.0', from: '0.4.2', last: null });
    expect(readUpdateStore(p)).toEqual({ pending: '0.5.0', from: '0.4.2', last: null });
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({ pending: '0.5.0', from: '0.4.2', last: null });
    const attempted = rememberPending(EMPTY_UPDATE_STORE, '0.5.0', '0.4.2', true);
    writeUpdateStore(p, attempted);
    expect(readUpdateStore(p)).toEqual(attempted);
    // 前の版が書いた形（pending だけ）も読める
    writeFileSync(p, JSON.stringify({ pending: '0.5.0' }));
    expect(readUpdateStore(p)).toEqual({ pending: '0.5.0', from: null, last: null });
    writeFileSync(p, '{broken');
    expect(readUpdateStore(p)).toEqual(EMPTY_UPDATE_STORE);
  });
  it('起動時：pending が今の版と同じなら字幕を出す。古ければ消す。新しければまだ入れ替わっていないので残す', () => {
    const s = (pending: string | null, from: string | null = null, last: UpdateStore['last'] = null): UpdateStore => ({ pending, from, last });
    expect(resolveUpdated(s('0.5.0'), '0.5.0', compareVersions)).toEqual({ store: s('0.5.0'), updated: '0.5.0', lastFrom: null });
    expect(resolveUpdated(s('0.4.2', '0.4.1'), '0.5.0', compareVersions)).toEqual({ store: s(null), updated: null, lastFrom: null });
    expect(resolveUpdated(s('0.6.0', '0.5.0'), '0.5.0', compareVersions)).toEqual({ store: s('0.6.0', '0.5.0'), updated: null, lastFrom: null });
    expect(resolveUpdated(s(null), '0.5.0', compareVersions)).toEqual({ store: s(null), updated: null, lastFrom: null });
  });
  it('更新した後は、次に更新するまで前の版（lastFrom）を出す。字幕を見ても残す', () => {
    const cmp = compareVersions;
    // 0.4.2 で入れて再起動 → 0.5.0 で起動：字幕と「変わったこと」の起点
    let store = rememberPending(EMPTY_UPDATE_STORE, '0.5.0', '0.4.2');
    expect(store).toEqual({ pending: '0.5.0', from: '0.4.2', last: null });
    const r = resolveUpdated(store, '0.5.0', cmp);
    expect(r).toEqual({ store: { pending: '0.5.0', from: '0.4.2', last: { from: '0.4.2', to: '0.5.0' } }, updated: '0.5.0', lastFrom: '0.4.2' });
    // 字幕を見た：pending は消すが last は残す（次の起動でも lastFrom）
    store = clearPending(r.store, '0.5.0');
    expect(store).toEqual({ pending: null, from: null, last: { from: '0.4.2', to: '0.5.0' } });
    expect(resolveUpdated(store, '0.5.0', cmp)).toEqual({ store, updated: null, lastFrom: '0.4.2' });
    // ほかの手段（入れ直し）で 0.6.0 になった：last は今の版への更新ではないので出さない
    expect(resolveUpdated(store, '0.6.0', cmp).lastFrom).toBeNull();
    // 起点が今の版より古くなければ last にしない（壊れた覚え書き）
    expect(resolveUpdated(rememberPending(EMPTY_UPDATE_STORE, '0.5.0', '0.5.0'), '0.5.0', cmp).lastFrom).toBeNull();
  });
});

describe('トレイのメニューの更新の行', () => {
  const ja = (k: keyof typeof UPDATE_LABELS.ja) => UPDATE_LABELS.ja[k];
  const en = (k: keyof typeof UPDATE_LABELS.en) => UPDATE_LABELS.en[k];
  it('準備できた → 再起動して更新／作業の終わりを待つ → 作業のあとで再起動（チェック付き）／失敗 → 更新を再試行', () => {
    expect(updateMenuRows(state({ phase: 'ready', version: '0.5.0', percent: 100 }), ja)).toEqual([{ action: 'install', label: '再起動して更新' }]);
    expect(updateMenuRows(state({ phase: 'ready', version: '0.5.0', waiting: true }), ja)).toEqual([{ action: 'cancel', label: '作業のあとで再起動', checked: true }]);
    expect(updateMenuRows(state({ phase: 'error', error: 'update.error.download' }), ja)).toEqual([{ action: 'retry', label: '更新を再試行' }]);
    expect(updateMenuRows(state({ phase: 'ready', version: '0.5.0' }), en)).toEqual([{ action: 'install', label: 'Restart to update' }]);
  });
  it('最新・ダウンロード中・再起動中・無効では出さない。page では新しい版があるときだけダウンロード', () => {
    expect(updateMenuRows(state({}), ja)).toEqual([]);
    expect(updateMenuRows(state({ phase: 'downloading', version: '0.5.0', percent: 42 }), ja)).toEqual([]);
    expect(updateMenuRows(state({ phase: 'ready', version: '0.5.0', restarting: true }), ja)).toEqual([]);
    expect(updateMenuRows(state({ phase: 'ready', version: '0.5.0', enabled: false }), ja)).toEqual([]);
    expect(updateMenuRows(state({ mode: 'page', phase: 'available', version: '0.5.0' }), ja)).toEqual([{ action: 'open', label: 'ダウンロード' }]);
    expect(updateMenuRows(state({ mode: 'page', phase: 'none' }), ja)).toEqual([]);
  });
});

describe('新しい版のリリースノート（Release の添付 release-notes.json）', () => {
  const rel = (version: string, extra: Record<string, unknown> = {}) => ({
    version, date: '2026-12-20', title: { ja: `${version} の題`, en: `Title ${version}` },
    sections: [{ kind: 'fix', items: [{ ja: '直しました。', en: 'Fixed.' }] }], ...extra,
  });
  it('今の版より新しく、見つかった版までを新しい順に取り出す', () => {
    const json = [rel('0.5.1'), rel('0.5.0'), { version: '0.4.9', date: '2026-12-19', visible: false }, rel('0.4.8'), rel('0.4.2')];
    expect(notesBetween(json, '0.4.8', '0.5.0')?.map((r) => r.version)).toEqual(['0.5.0', '0.4.9']);
    expect(notesBetween(json, '0.4.8', 'v0.5.0')?.[1]).toEqual({ version: '0.4.9', date: '2026-12-19', visible: false });
  });
  it('配列でない・見つかった版が入っていない（古い添付）ときは null', () => {
    expect(notesBetween({ version: '0.5.0' }, '0.4.2', '0.5.0')).toBeNull();
    expect(notesBetween([rel('0.4.9')], '0.4.2', '0.5.0')).toBeNull();
    expect(notesBetween('<html>', '0.4.2', '0.5.0')).toBeNull();
  });
  it('形の合わない版・項目は捨て、種類の順に並べる', () => {
    expect(sanitizeRelease({ version: 'x', date: '2026-12-20' })).toBeNull();
    expect(sanitizeRelease(rel('0.5.0', { sections: [{ kind: 'fix', items: [{ ja: 'a。', en: 'a' }] }, { kind: 'notice', items: [{ ja: 'b。' }] }, { kind: 'odd', items: [{ ja: 'c。' }] }] }))).toEqual({
      version: '0.5.0', date: '2026-12-20', title: { ja: '0.5.0 の題', en: 'Title 0.5.0' },
      sections: [{ kind: 'notice', items: [{ ja: 'b。', en: 'b。' }] }, { kind: 'fix', items: [{ ja: 'a。', en: 'a' }] }],
    });
    // 題も項目も無い版は内部の改善として扱う
    expect(sanitizeRelease(rel('0.5.0', { title: null }))).toEqual({ version: '0.5.0', date: '2026-12-20', visible: false });
    expect((sanitizeRelease(rel('0.5.0', { title: { ja: 'あ'.repeat(1000) } }))?.title?.ja ?? '').length).toBe(400);
  });
});

describe('配布まわりの判定', () => {
  it('app-update.yml から owner と repo を読む（publish の設定と更新を探す先が合っているか）', () => {
    const yml = 'provider: github\nowner: tekalu1\nrepo: albireo\nupdaterCacheDirName: albireo-updater\n';
    expect(parsePublish(yml)).toEqual({ owner: 'tekalu1', repo: 'albireo' });
    expect(parsePublish('provider: generic\nurl: https://example.com\n')).toBeNull();
    expect(releasesPageUrl('tekalu1', 'albireo')).toBe('https://github.com/tekalu1/albireo/releases/latest');
    expect(latestReleaseApiUrl('tekalu1', 'albireo')).toBe('https://api.github.com/repos/tekalu1/albireo/releases/latest');
    expect(releaseNotesAssetUrl('tekalu1', 'albireo', '0.5.0')).toBe('https://github.com/tekalu1/albireo/releases/download/v0.5.0/release-notes.json');
    expect(releaseTagPageUrl('tekalu1', 'albireo', 'v0.5.0')).toBe('https://github.com/tekalu1/albireo/releases/tag/v0.5.0');
    expect(releaseTagPageUrl('tekalu1', 'albireo', null)).toBe('https://github.com/tekalu1/albireo/releases');
  });
  it('署名のない Mac を見分ける（Developer ID Application の Authority があるときだけ署名あり）', () => {
    expect(isDeveloperIdSigned('Authority=Developer ID Application: Example Inc (ABCDE12345)')).toBe(true);
    expect(isDeveloperIdSigned('Signature=adhoc\nTeamIdentifier=not set')).toBe(false);
    expect(isDeveloperIdSigned('code object is not signed at all')).toBe(false);
  });
});

it('再起動したのに同じ版だったときだけ、失敗を一度知らせる', () => {
  const tried = rememberPending(EMPTY_UPDATE_STORE, '0.5.0', '0.4.2', true);
  const first = resolveUpdated(tried, '0.4.2', compareVersions);
  expect(first.failed).toBe(true);
  expect(resolveUpdated(first.store, '0.4.2', compareVersions).failed).toBeFalsy();
  expect(resolveUpdated(tried, '0.5.0', compareVersions).updated).toBe('0.5.0');
  expect(resolveUpdated(tried, '0.4.3', compareVersions).failed).toBeFalsy();
  const quit = rememberPending(EMPTY_UPDATE_STORE, '0.5.0', '0.4.2');
  expect(resolveUpdated(quit, '0.4.2', compareVersions).failed).toBeFalsy();
});

it('閉じたキャラで再起動に入るときだけ吹き出しを出す', () => {
  const view = { restarting: false, open: false, off: false };
  expect(restartCaption(view, true)).toBe('update.restarting');
  expect(restartCaption(view, false)).toBeNull();
  expect(restartCaption({ ...view, open: true }, true)).toBeNull();
  expect(restartCaption({ ...view, off: true }, true)).toBeNull();
  expect(restartCaption({ ...view, restarting: true }, true)).toBeNull();
});
