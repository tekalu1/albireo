// Pleiad の web/ui/components/Button.tsx（fa5c77882）の写し
import type { ComponentPropsWithRef } from 'react';

export function Button({ type = 'button', ...props }: ComponentPropsWithRef<'button'>) {
  return <button type={type} {...props} />;
}
