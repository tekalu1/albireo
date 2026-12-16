// Windows では初回の spawn 自体が数秒かかることがある。SDK の標準入出力をそのまま中継する。
import { spawn } from 'node:child_process';
import { parentPort, workerData } from 'node:worker_threads';
import type { SpawnOptions } from '@anthropic-ai/claude-agent-sdk';

const { command, args, cwd, env } = workerData as SpawnOptions;
const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout, { end: false });
child.on('error', () => { /* 検出後に削除された場合も close で終了を通知する */ });
child.stdin.on('error', () => { /* 終了と書き込みが重なった */ });
parentPort!.on('message', (signal: NodeJS.Signals) => child.kill(signal));
child.on('close', code => {
  // 標準出力を親へ渡し切ったら、このワーカーだけを終了する。
  process.stdout.write('', () => process.exit(code ?? 1));
});
