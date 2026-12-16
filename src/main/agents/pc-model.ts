import { DEFAULT_AGENT, NEXUS_MODEL } from '@shared/agent';
import { AgentError } from './turn';

const models = [DEFAULT_AGENT.model, 'accounts/fireworks/models/deepseek-v4p1-flash-1214', NEXUS_MODEL];

// 1 回の依頼の中では、応答できた候補を次の手にも使う。やり直すのは推論だけ。
// 接続から本文の読み切りまでを計り、UI Automation や人の操作を待つ時間は含めない。
export function pcModel(signal: AbortSignal, initial = DEFAULT_AGENT.model) {
  let index = models.indexOf(initial);
  if (index < 0) throw new AgentError('model');
  return async function infer<T>(request: (model: string, attempt: AbortSignal) => Promise<T>): Promise<T> {
    for (;;) {
      signal.throwIfAborted();
      const attempt = AbortSignal.any([signal, AbortSignal.timeout(3500)]);
      try {
        const result = await request(models[index], attempt);
        attempt.throwIfAborted();
        return result;
      } catch (error) {
        signal.throwIfAborted();
        const retryable = attempt.aborted || error instanceof TypeError ||
          (error instanceof AgentError && (error.reason === 'net' || error.reason === 'model'));
        if (!retryable || index === models.length - 1) throw error;
        index++;
      }
    }
  };
}
