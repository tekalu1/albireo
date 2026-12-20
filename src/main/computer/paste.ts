import { setTimeout as delay } from 'node:timers/promises';
import { clipboard, ClipboardItem } from 'electron';
import { parseFragment, serializeOuter, defaultTreeAdapter as tree, type DefaultTreeAdapterTypes } from 'parse5';
import type { ToolResult } from '@shared/tools';

type Element = DefaultTreeAdapterTypes.Element;
type Child = DefaultTreeAdapterTypes.ChildNode;
export type PasteKey = (text: string, title: string, signal: AbortSignal) => Promise<ToolResult>;

function style(element: Element) {
  let attr = element.attrs.find(a => a.name === 'style');
  if (!attr) {
    attr = { name: 'style', value: '' };
    element.attrs.push(attr);
  }
  return attr;
}

const block = /^(p|div|ul|ol|li|h[1-6]|blockquote|pre|table|tr)$/;

function formatCell(cell: Element) {
  if (!cell.attrs.some(a => a.name === 'border')) {
    const css = style(cell);
    if (!/(?:^|;)\s*border(?:-[\w-]+)?\s*:/i.test(css.value)) {
      css.value = 'border:1px solid #000;padding:4px;' + css.value;
    }
  }
  // 貼り付け先の箇条書きの字下げを引き継がない。既存の段落やリストは p に入れ子にしない。
  const reset = 'margin:0;text-indent:0';
  const children = cell.childNodes;
  cell.childNodes = [];
  const makeParagraph = () => tree.createElement('p', cell.namespaceURI, [{ name: 'style', value: reset }]);
  if (!children.length) tree.appendChild(cell, makeParagraph());
  let paragraph: Element | undefined;
  for (const child of children) {
    if ('tagName' in child && block.test(child.tagName)) {
      paragraph = undefined;
      const attr = style(child);
      attr.value = attr.value ? attr.value + ';' + reset : reset;
      tree.appendChild(cell, child);
    } else {
      if (!paragraph) {
        paragraph = makeParagraph();
        tree.appendChild(cell, paragraph);
      }
      tree.appendChild(paragraph, child);
    }
  }
}

export function pasteContent(source: string, text?: string) {
  const fragment = parseFragment(source, { sourceCodeLocationInfo: true });
  let html = '', offset = 0;
  function visit(node: Child, inTable: boolean): string {
    if ('value' in node) return node.value.replace(/[\t\r\n ]+/g, ' ');
    if (!('tagName' in node)) return '';
    const tag = node.tagName;
    if (tag === 'script' || tag === 'style') return '';
    if (tag === 'br') return '\n';
    const inside = inTable || tag === 'table';
    const parts = node.childNodes.map(child => visit(child, inside));
    if (inTable && (tag === 'td' || tag === 'th')) formatCell(node);
    // 外側の表だけを書き戻し、表の前後の引用符、空白、文字参照は元のまま残す。
    const loc = node.sourceCodeLocation;
    if (tag === 'table' && !inTable && loc) {
      html += source.slice(offset, loc.startOffset) + serializeOuter(node);
      offset = loc.endOffset;
    }
    if (tag === 'tr') {
      return parts.filter((_, i) => /^(td|th)$/.test(node.childNodes[i].nodeName))
        .map(cell => cell.trim()).join('\t') + '\n';
    }
    if (/^(table|thead|tbody|tfoot)$/.test(tag)) return parts.filter(s => s !== ' ').join('');
    return parts.join('') + (block.test(tag) ? '\n' : '');
  }
  const plain = fragment.childNodes.map(node => visit(node, false)).join('').replace(/^[ \n]+|[ \n]+$/g, '');
  return { html: html + source.slice(offset), text: text ?? plain };
}

// 戻せない形式（ファイルなど）や読めないときも貼り付けは止めない。止めると AI が文字で打ち込む回り道に戻るため。
// 読めなかったときは undefined を返し、貼った後に戻さない。
async function snapshot(): Promise<ClipboardItem[] | undefined> {
  try {
    const saved: ClipboardItem[] = [];
    for (const item of await clipboard.read()) {
      // getType は元のクリップボードを参照するので、上書き前に実データを取得する。
      const data: ConstructorParameters<typeof ClipboardItem>[0] = {};
      for (const type of item.types) {
        if (['text/plain', 'text/html', 'text/rtf'].includes(type) || type.startsWith('image/')) {
          data[type] = await item.getType(type);
        }
      }
      if (Object.keys(data).length) saved.push(new ClipboardItem(data));
    }
    return saved;
  } catch {
    return undefined;
  }
}

async function readHtml() {
  const item = (await clipboard.read()).find(entry => entry.types.includes('text/html'));
  return item && (await item.getType('text/html')).text();
}

// キー送信後、前面のアプリがクリップボードを非同期に読む時間を確保する。
const PASTE_READ_MS = 300;
let pasting = false;

export async function paste(q: Record<string, unknown>, signal: AbortSignal, sendKey?: PasteKey) {
  if (typeof q.html !== 'string' || !q.html.trim()) throw new Error('computer.args: html');
  if (q.text !== undefined && typeof q.text !== 'string') throw new Error('computer.args: text');
  if (!sendKey) throw new Error('computer.unavailable');
  signal.throwIfAborted();
  if (pasting) throw new Error('computer.busy');
  const content = pasteContent(q.html, q.text);
  pasting = true;
  try {
    const saved = await snapshot();
    signal.throwIfAborted();
    await clipboard.write([new ClipboardItem({ 'text/html': content.html, 'text/plain': content.text })]);
    let written: string | undefined;
    try {
      // OS が HTML にヘッダーを付ける場合があるため、書いた後の値で比較する。
      written = await readHtml();
      signal.throwIfAborted();
      return await sendKey(process.platform === 'darwin' ? 'cmd+v' : 'ctrl+v',
        typeof q.title === 'string' ? q.title : '書式を保って貼る', signal);
    } finally {
      await delay(PASTE_READ_MS);
      // 待っている間に人がコピーしたものを上書きしない。
      if (saved && (written === undefined || await readHtml() === written)) {
        if (saved.length) await clipboard.write(saved);
        else clipboard.clear();
      }
    }
  } finally {
    pasting = false;
  }
}
