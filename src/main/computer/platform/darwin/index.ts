import type { Desktop } from '../types';

export type MacPermission = 'accessibility' | 'screen-recording';
export type PermissionState = 'unknown' | 'denied' | 'granted' | 'restart-required';

function unavailable(): never { throw new Error('computer.platform'); }

export const mac: Desktop = {
  windows: unavailable, elements: unavailable, act: unavailable, close() {},
};
