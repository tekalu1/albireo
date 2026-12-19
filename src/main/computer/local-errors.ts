// Albireo の要素の道具（computer_windows など）が返す内部の失敗の鍵を、AI が次に取れる動作の分かる文にする。
// 文は会話の言語。鍵そのものは AI に返さない。

export const localErrorKey = (raw: string): string => raw.split(':', 1)[0].trim();

/** 結果が失敗を示す内部の鍵か（inputUnverified・menuUnverified は操作関数が throw せず文字列で返す） */
export function isLocalFailureText(text: string): boolean {
  return ['computer.inputUnverified', 'computer.menuUnverified'].includes(localErrorKey(text));
}

export function localFailureText(raw: string, lang: 'ja' | 'en'): string {
  const key = localErrorKey(raw);
  const detail = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1).trim() : '';
  const ja = lang !== 'en';
  switch (key) {
    case 'computer.window':
      return ja
        ? `窓 ${detail || '?'} は今はありません。computer_windows で一覧を取り直してください。`
        : `Window ${detail || '?'} no longer exists. List the windows again with computer_windows.`;
    case 'computer.number':
      return ja
        ? '直前の要素番号は今は使えません。computer_elements で番号を取り直してください。'
        : 'The previous element number is no longer valid. Get the numbers again with computer_elements.';
    case 'computer.windowChanged':
      return ja
        ? '操作中に窓が変わったか閉じられました。computer_windows と computer_elements で番号を取り直してください。'
        : 'The window changed or closed during the operation. Get the window and element numbers again with computer_windows and computer_elements.';
    case 'computer.inputUnverified':
      return ja
        ? '文字が入ったか確かめられませんでした。画面を撮って確かめ、入っていなければ番号を取り直して入れ直してください。'
        : 'Could not verify that the text was entered. Take a screenshot to check; if it is missing, get the element number again and retype it.';
    case 'computer.menuUnverified':
      return ja
        ? 'メニューが開いたか確かめられませんでした。画面を撮って確かめてください。'
        : 'Could not verify that the menu opened. Take a screenshot to check.';
    case 'computer.args':
      return ja
        ? `引数 ${detail || '?'} が正しくありません。道具の入力の形を確かめて直してください。`
        : `Argument ${detail || '?'} is invalid. Check the tool input schema and correct it.`;
    case 'computer.permission':
      return ja
        ? 'PC の要素を読む権限がありません。OS の設定で Albireo の操作・画面の権限を確かめてください。'
        : 'Albireo does not have permission to inspect PC controls. Check Albireo\'s accessibility and screen permissions in the OS settings.';
    case 'computer.busy':
      return ja
        ? '別の PC 操作を実行中です。終わってからもう一度呼んでください。'
        : 'Another PC operation is still running. Wait for it to finish, then call the tool again.';
    case 'computer.stopped':
      return ja ? '操作は止められました。' : 'The operation was stopped.';
    case 'computer.bounds':
      return ja
        ? '対象が画面の範囲外です。画面を撮り直して位置を確かめてください。'
        : 'The target is outside the screen. Take a new screenshot and check the position.';
    case 'computer.secureInput':
      return ja
        ? '安全な入力欄にはキーを送れません。人に入力を頼んでください。'
        : 'Keys cannot be sent to a secure input field. Ask the user to enter it.';
    case 'computer.timeout':
      return ja
        ? '操作が時間内に終わりませんでした。状態を確かめてからもう一度試してください。'
        : 'The operation did not finish in time. Check the current state before trying again.';
    case 'computer.systemKey':
      return ja
        ? 'そのキーは OS が予約しているため送れません。別の操作方法を使ってください。'
        : 'That key is reserved by the OS. Use another way to operate it.';
    case 'computer.platform':
      return ja
        ? 'この OS ではその操作を使えません。'
        : 'That operation is not available on this OS.';
    case 'computer.uia':
      return ja
        ? 'アプリの要素を操作できませんでした。画面を撮り、座標の道具で操作してください。'
        : 'Could not operate the app control. Take a screenshot and use the coordinate tools instead.';
    case 'computer.launch':
      return ja
        ? 'アプリを開けませんでした。名前を確かめてください。'
        : 'Could not open the app. Check its name.';
    default:
      if (key.startsWith('computer.')) {
        return ja
          ? 'PC 操作に失敗しました。画面の状態を確かめてください。'
          : 'The PC operation failed. Check the current screen state.';
      }
      return ja ? `操作に失敗しました: ${raw}` : `The operation failed: ${raw}`;
  }
}
