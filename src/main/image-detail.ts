// 既に取得した画像から、札が避ける文字・線の区画を調べる。画面の撮り直しはしない。
import { nativeImage } from 'electron';
import { screenDetail } from '@shared/screen-detail';

export function imageDetail(bytes?: Uint8Array) {
  if (!bytes?.length) return;
  try {
    const image = nativeImage.createFromBuffer(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
    if (!image.isEmpty()) {
      const { width, height } = image.getSize();
      return screenDetail(image.toBitmap(), width, height);
    }
  } catch { /* 読めなければ印と画像の端だけを避ける */ }
}
