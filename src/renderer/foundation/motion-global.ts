// モックの土台（parts.js・character.js）は window.Motion（motion の UMD）を前提に書いてある。
// 書き直さずに使うため、npm の motion を window.Motion に載せる。必ず foundation の JS より先に import する。
import * as Motion from 'motion';

(window as any).Motion = Motion;
