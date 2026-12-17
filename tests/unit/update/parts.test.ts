import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareVersions, displayVersion, isNewerVersion, parseVersion } from '../../../src/main/update/version';
import { readUpdateStore, resolveUpdated, writeUpdateStore } from '../../../src/main/update/store';
import { UPDATE_LABELS, updateMenuRows } from '../../../src/main/update/menu';
import { isDeveloperIdSigned, parsePublish, latestReleaseApiUrl, releasesPageUrl } from '../../../src/main/update/platform';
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
    expect(compareVersions('x', '0.4.2')).toBeNull();
  });
  it('正式版のときは先行版を新しい版とみなさない（先行版のときだけ見る）', () => {
    expect(isNewerVersion('v0.5.0', '0.4.2')).toBe(true);
    expect(isNewerVersion('v0.4.2', '0.4.2')).toBe(false);
    expect(isNewerVersion('v0.4.1', '0.4.2')).toBe(false);
    expect(isNewerVersion('v0.6.0-beta.1', '0.4.2')).toBe(false);
    expect(isNewerVersion('v0.2.0-beta.2', '0.2.0-beta.1')).toBe(true);
    expect(isNewerVersion('nonsense', '0.4.2')).toBe(false);
  });
});

describe('更新後の字幕の覚え書き（update.json）', () => {
  it('書いて読める。壊れたファイルは空として読む', () => {
    const dir = mkdtempSync(join(tmpdir(), 'albireo-update-'));
    const p = join(dir, 'sub', 'update.json');
    expect(readUpdateStore(p)).toEqual({ pending: null });
    writeUpdateStore(p, { pending: '0.5.0' });
    expect(readUpdateStore(p)).toEqual({ pending: '0.5.0' });
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({ pending: '0.5.0' });
    writeFileSync(p, '{broken');
    expect(readUpdateStore(p)).toEqual({ pending: null });
  });
  it('起動時：pending が今の版と同じなら字幕を出す。古ければ消す。新しければまだ入れ替わっていないので残す', () => {
    expect(resolveUpdated({ pending: '0.5.0' }, '0.5.0', compareVersions)).toEqual({ store: { pending: '0.5.0' }, updated: '0.5.0' });
    expect(resolveUpdated({ pending: '0.4.2' }, '0.5.0', compareVersions)).toEqual({ store: { pending: null }, updated: null });
    expect(resolveUpdated({ pending: '0.6.0' }, '0.5.0', compareVersions)).toEqual({ store: { pending: '0.6.0' }, updated: null });
    expect(resolveUpdated({ pending: null }, '0.5.0', compareVersions)).toEqual({ store: { pending: null }, updated: null });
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

describe('配布まわりの判定', () => {
  it('app-update.yml から owner と repo を読む（publish の設定と更新を探す先が合っているか）', () => {
    const yml = 'provider: github\nowner: tekalu1\nrepo: albireo\nupdaterCacheDirName: albireo-updater\n';
    expect(parsePublish(yml)).toEqual({ owner: 'tekalu1', repo: 'albireo' });
    expect(parsePublish('provider: generic\nurl: https://example.com\n')).toBeNull();
    expect(releasesPageUrl('tekalu1', 'albireo')).toBe('https://github.com/tekalu1/albireo/releases/latest');
    expect(latestReleaseApiUrl('tekalu1', 'albireo')).toBe('https://api.github.com/repos/tekalu1/albireo/releases/latest');
  });
  it('署名のない Mac を見分ける（Developer ID Application の Authority があるときだけ署名あり）', () => {
    expect(isDeveloperIdSigned('Authority=Developer ID Application: Example Inc (ABCDE12345)')).toBe(true);
    expect(isDeveloperIdSigned('Signature=adhoc\nTeamIdentifier=not set')).toBe(false);
    expect(isDeveloperIdSigned('code object is not signed at all')).toBe(false);
  });
});
