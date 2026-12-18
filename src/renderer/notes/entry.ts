// ノートの窓の入口。土台 → ノートの値 → 見た目 → 辞書 → 動きの順に読む
import '../foundation';
import './tokens.notes.css';
import './notes.css';
import './i18n.notes';
import { startNotes } from './notes';

startNotes(document.getElementById('note')!);
