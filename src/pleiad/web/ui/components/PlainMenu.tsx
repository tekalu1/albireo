// Pleiad の web/ui/components/PlainMenu.tsx（fa5c77882）の写し
import type { ComponentPropsWithRef } from 'react';
import { Button } from './Button';

// 位置と見た目を呼び出し側が決める素のメニュー（プレビューの窓の ⋮ と、窓の中のページの頼みのメニュー）。role だけをここで固定する。
export function MenuSurface(props: Omit<ComponentPropsWithRef<'div'>, 'role'>) {
  return <div {...props} role="menu" />;
}

export function MenuAction(props: Omit<ComponentPropsWithRef<'button'>, 'role'>) {
  return <Button {...props} role="menuitem" />;
}
