import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';

// browser_snapshot が操作候補しか返さない版の補完。専用の既存セッションだけで読み、再取得・遷移はしない。
// 入力値や非表示の文を拾わず、見出しタグのないページでもタイトルと表示中の本文を区別する。
const readVisible = `(() => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let node; text.length < 4500 && (node = walker.nextNode());) {
    const el = node.parentElement;
    const value = node.nodeValue.trim();
    if (!value || !el || el.closest('script,style,noscript,template,form,input,textarea,select,[contenteditable],[aria-hidden="true"]')
        || !el.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
    text += value + '\\n';
  }
  return {url:location.href, title:document.title.slice(0,300), text:text.slice(0,4500)};
})()`;

async function readCurrent(signal: AbortSignal, body: boolean) {
  const dir = join(app.getPath('userData'), 'computer');
  const exe = join(app.getAppPath().replace(/\.asar$/, '.asar.unpacked'), 'node_modules/agent-browser/bin/agent-browser-win32-x64.exe');
  if (createHash('sha256').update(await readFile(exe)).digest('hex') !==
      'af1ff5f2afd5c187fb50ac3bbc1e7114baadc180d67cef63f644af9031be5049') return;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|PROGRAMFILES|PROGRAMFILES\(X86\)|COMSPEC)$/i.test(key)));
  const script = body ? readVisible : `({
    url: location.href, title: document.title.slice(0,300),
    heading: Array.from(document.querySelectorAll('h1,[role="heading"][aria-level="1"]'))
      .find(el => !el.closest('[aria-hidden="true"]') && el.checkVisibility({visibilityProperty:true,opacityProperty:true}))
      ?.innerText?.trim().slice(0,300)
  })`;
  const { stdout } = await promisify(execFile)(exe, ['--json', 'eval', script], {
    signal, windowsHide: true, timeout: 2500, encoding: 'utf8',
    env: {
      ...env, AGENT_BROWSER_SOCKET_DIR: join(dir, 'socket'), AGENT_BROWSER_PROFILE: join(dir, 'chrome'),
      AGENT_BROWSER_SESSION: 'albireo-' + createHash('sha256').update(dir).digest('hex').slice(0,12),
    },
  });
  return JSON.parse(stdout).data?.result as { url: string; title: string; heading?: string; text?: string } | undefined;
}

// 見出しだけを求められたときは、補えた文字を再びモデルに言い換えさせない。
export function headingReply(request: string, content: string) {
  if (!/(?:見出し(?:の文字)?(?:だけ|のみ)?を?(?:教えて|答えて|読んで|表示して)?(?:ください)?|\bheading(?: text)?(?: only)?)[。？！.?!\s]*$/i.test(request) ||
      /本文|段落|翻訳|訳し|要約|比較|説明|リンク|クリック|タグ|タイトル|複数|すべて|paragraph|translat|summari|compar|explain|link|click|title|html/i.test(request)) return;
  try {
    const { headingText } = JSON.parse(content);
    if (typeof headingText === 'string' && headingText.trim()) return headingText;
  } catch { /* 読み取り失敗の説明はそのままモデルへ */ }
}

export async function withPageText(name: string, result: unknown, request: string, signal: AbortSignal, read = readCurrent) {
  if ((name !== 'browser_open' && name !== 'browser_snapshot') || typeof result !== 'string') return result;
  const heading = /見出し|タイトル|heading|title/i.test(request);
  const body = /本文|段落|要約|翻訳|訳し|訳す|paragraph|summari[sz]|translat/i.test(request) ||
    (!heading && /内容|読ん|読み|文字|text|read/i.test(request));
  if (!body && !heading) return result;
  try {
    const current = JSON.parse(result);
    if (!Array.isArray(current.elements) || !/^https?:\/\//.test(current.url) || current.text !== undefined) return result;
    if (!body && current.title) return result;
    const page = await read(signal, body);
    signal.throwIfAborted();
    if (page && page.url === current.url) {
      // 空の見出し一覧は「見出しがない」証拠にならない。タイトルを補ったときは読む文字だけを示す。
      if (heading && !current.headings?.length && (page.heading || page.title)) {
        delete current.headings;
        current.headingText = page.heading || page.title;
      }
      return JSON.stringify({ ...current, title: page.title, text: body ? page.text : undefined });
    }
  } catch {
    signal.throwIfAborted();
  }
  return result;
}
