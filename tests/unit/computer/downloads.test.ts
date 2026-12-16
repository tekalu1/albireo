import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { browserExecutable } from '../../../src/main/computer/helper';
import { startComputerDownload } from '../../../src/main/computer/downloads';

const paths = vi.hoisted(() => ({ root:'' }));
vi.mock('electron', () => ({ app:{ getPath:()=>paths.root, getAppPath:()=>paths.root } }));

test.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('切断後は途中から再開し、照合が済むまで使わない', async () => {
  paths.root = mkdtempSync(join(tmpdir(),'albireo-download-'));
  const emit = vi.fn();
  const file = readFileSync('node_modules/agent-browser/bin/agent-browser-win32-x64.exe');
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(file.subarray(0,100)))
    .mockResolvedValueOnce(new Response(file.subarray(100), {
      status:206, headers:{'content-range':'bytes 100-' + (file.length-1) + '/' + file.length},
    }));
  vi.stubGlobal('fetch',request);
  try {
    await startComputerDownload('agent-browser',emit);
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ error:'computer.download', received:100 }));
    expect(browserExecutable()).toBeUndefined();
    await startComputerDownload('agent-browser',emit);
    expect(request.mock.calls[1][1].headers.Range).toBe('bytes=100-');
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ done:true, received:file.length }));
    expect(browserExecutable()).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
    rmSync(paths.root,{ recursive:true, force:true });
  }
});
