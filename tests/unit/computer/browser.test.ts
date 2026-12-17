import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect, test } from 'vitest';
import { Browser, elements } from '../../../src/main/computer/browser';

test('押せない見出し・無効なボタンを省いて番号を保つ', () => {
  expect(elements({
    refs: { e1:{role:'heading',name:'test'}, e2:{role:'button',name:'削除'}, e3:{role:'link',name:'次'} },
    snapshot: '- button "削除" [disabled, ref=e2]\n- link "次" [ref=e3]',
  }).map(e => e.n)).toEqual([3]);
});

test.skipIf(process.platform !== 'win32' || !process.env.ALBIREO_SMOKE_DIR)(
  '専用 Chrome の DOM に番号で入力し、リンク先まで進む', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'albireo-browser-'));
    const browser = new Browser(resolve('node_modules/agent-browser/bin/agent-browser-win32-x64.exe'),dir);
    const server = createServer((req,res) => {
      res.setHeader('Content-Type','text/html;charset=utf-8');
      if (req.url === '/canvas') return res.end(
        '<canvas width="350" height="120" onclick="this.outerHTML=\'<button>成功</button>\'"></canvas>');
      res.end(req.url?.startsWith('/ok') ? '<h1>受付結果</h1><button>完了</button>' :
        '<input aria-label="題" oninput="document.links[0].href=this.value"><a href="/fail">次</a>');
    });
    const signal = AbortSignal.timeout(25000);
    await new Promise<void>(r => server.listen(0,'127.0.0.1',r));
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error();
      const url = 'http://127.0.0.1:' + addr.port;
      const first = await browser.open(url,signal);
      expect(first.items.map(i => i.name)).toEqual(['題','次']);
      const mark = (e: typeof first.items[number]) => { expect(e.rect.w).toBeGreaterThan(0); };
      const second = await browser.act(first.items[0].n,signal,mark,'/ok');
      const next = await browser.act(second.items[1].n,signal,mark);
      expect(next.url).toBe(url+'/ok');
      expect(next.items[0].name).toBe('完了');
      expect(next.headings).toEqual([{level:'H1',name:'受付結果'}]);
      expect(await browser.stream(signal)).toBeGreaterThan(0);
      expect((await browser.open(url+'/canvas',signal,true)).items).toEqual([]);
      const shot = await browser.capture(signal);
      expect(shot.rect.w).toBeGreaterThan(350);
      expect(shot.png.readUInt32BE(16)).toBe(shot.rect.w);
      const clicked = await browser.clickPoint({x:80,y:60},signal);
      expect(clicked.items[0].name).toBe('成功');
    } finally {
      await browser.close();
      server.close();
      rmSync(dir,{ recursive:true, force:true, maxRetries:5, retryDelay:200 });
    }
  }, 30000);
