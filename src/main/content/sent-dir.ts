// 送ったもの（Pleiad の線の画像・星へドロップした添付）を残す所。持ち主：単位 E（content）と単位 A（attach）が共有する。
// 記録（thread.jsonl）がパスを指すので、tmp ではなく userData に置く（承認済みモック 05-annotation の 05-3）。
import { app } from 'electron';
import { join } from 'node:path';

export const sentDir = () => join(app.getPath('userData'), 'attachments');
