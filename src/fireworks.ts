import { defaultProvider, nexusKey, redact, serverlessKey, serverlessModel, type Provider } from './provider.js';
export type { Provider };

type Json = Record<string, any>;

export interface StreamDelta {
  kind: 'content' | 'reasoning';
  text: string;
  elapsedMs: number;
}

export interface ChatRequest {
  lane: string;
  provider?: Provider;
  model?: string;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  stream?: boolean;
  reasoning_effort?: 'none' | 'low';
  max_tokens?: number;
  temperature?: number;
  response_format?: { type: 'json_object' };
  onDelta?: (delta: StreamDelta) => void;
}

export interface ModelTelemetry {
  lane: string;
  provider: Provider;
  requestedModel: string;
  servedModel: string | null;
  status: number | null;
  ttftMs: number | null;
  firstContentMs: number | null;
  decodeMs: number | null;
  totalMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  decodeTokPerSec: number | null;
  e2eTokPerSec: number | null;
  costUsd: number | null;
  finishReason: string | null;
  error: string | null;
}

export interface ChatResult extends ModelTelemetry {
  text: string;
  reasoning: string;
}

const numOrNull = (x: unknown): number | null =>
  typeof x === 'number' && Number.isFinite(x) ? x : null;

export async function fireworksChat(req: ChatRequest): Promise<ChatResult> {
  const provider: Provider = req.provider ?? defaultProvider();
  const model =
    req.model ?? (provider === 'serverless' ? serverlessModel() : 'auto');
  const stream = req.stream ?? true;

  const result: ChatResult = {
    lane: req.lane,
    provider,
    requestedModel: model,
    servedModel: null,
    status: null,
    ttftMs: null,
    firstContentMs: null,
    decodeMs: null,
    totalMs: 0,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    decodeTokPerSec: null,
    e2eTokPerSec: null,
    costUsd: null,
    finishReason: null,
    error: null,
    text: '',
    reasoning: '',
  };

  const start = performance.now();
  try {
    const key =
      provider === 'serverless'
        ? serverlessKey() ?? nexusKey()
        : nexusKey();
    const body: Json = {
      model,
      messages: req.messages,
      stream,
      ...(req.max_tokens ? { max_tokens: req.max_tokens } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.reasoning_effort ? { reasoning_effort: req.reasoning_effort } : {}),
      ...(req.response_format ? { response_format: req.response_format } : {}),
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };

    const response = await fetch('https://api.fireworks.ai/inference/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });

    result.status = response.status;
    if (!response.ok) {
      result.error = redact(await response.text()).slice(0, 500);
      result.totalMs = performance.now() - start;
      return result;
    }

    const ingest = (data: Json, streamed: boolean) => {
      if (typeof data.model === 'string') result.servedModel = data.model;
      if (data.usage) {
        result.inputTokens =
          numOrNull(data.usage.prompt_tokens ?? data.usage.input_tokens) ?? result.inputTokens;
        result.outputTokens =
          numOrNull(data.usage.completion_tokens ?? data.usage.output_tokens) ??
          result.outputTokens;
        result.totalTokens = numOrNull(data.usage.total_tokens) ?? result.totalTokens;
        result.costUsd = numOrNull(data.usage.cost_usd) ?? result.costUsd;
      }
      result.costUsd = numOrNull(data.cost_usd) ?? result.costUsd;
      if (data.error) throw new Error(JSON.stringify(data.error));

      const choice = data.choices?.find((c: Json) => c.index === 0) ?? data.choices?.[0];
      const part = streamed ? choice?.delta : choice?.message;
      const elapsed = performance.now() - start;

      if (typeof part?.reasoning_content === 'string' && part.reasoning_content.length > 0) {
        if (result.ttftMs === null) result.ttftMs = elapsed;
        result.reasoning += part.reasoning_content;
        req.onDelta?.({ kind: 'reasoning', text: part.reasoning_content, elapsedMs: elapsed });
      }
      if (typeof part?.content === 'string' && part.content.length > 0) {
        if (result.ttftMs === null) result.ttftMs = elapsed;
        if (result.firstContentMs === null) result.firstContentMs = elapsed;
        result.text += part.content;
        req.onDelta?.({ kind: 'content', text: part.content, elapsedMs: elapsed });
      }
      if (typeof choice?.finish_reason === 'string') {
        result.finishReason = choice.finish_reason;
      }
    };

    if (!stream) {
      ingest((await response.json()) as Json, false);
    } else {
      if (!response.body) throw new Error('Missing stream body');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventLines: string[] = [];
      let doneMarker = false;

      const handleLine = (line: string) => {
        const clean = line.replace(/\r$/, '');
        if (clean === '') {
          if (eventLines.length) {
            const payload = eventLines.join('\n');
            eventLines = [];
            if (payload === '[DONE]') doneMarker = true;
            else ingest(JSON.parse(payload) as Json, true);
          }
        } else if (clean.startsWith('data:')) {
          eventLines.push(clean.slice(5).replace(/^ /, ''));
        }
      };

      try {
        while (!doneMarker) {
          const { value, done } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            handleLine(buffer.slice(0, nl));
            buffer = buffer.slice(nl + 1);
          }
          if (done) {
            if (buffer) handleLine(buffer);
            handleLine('');
            break;
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
  } catch (err) {
    result.error = redact(err instanceof Error ? err.message : String(err)).slice(0, 500);
  }

  result.totalMs = performance.now() - start;
  if (result.ttftMs !== null) {
    result.decodeMs = Math.max(1, result.totalMs - result.ttftMs);
  }
  if (result.outputTokens !== null && result.outputTokens > 0) {
    if (result.decodeMs !== null && result.decodeMs > 0) {
      result.decodeTokPerSec = Math.round((result.outputTokens / (result.decodeMs / 1000)) * 10) / 10;
    }
    if (result.totalMs > 0) {
      result.e2eTokPerSec = Math.round((result.outputTokens / (result.totalMs / 1000)) * 10) / 10;
    }
  }
  return result;
}
