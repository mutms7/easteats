import { z } from 'zod';

export interface ModelUsage {
  model: string; inputTokens: number; outputTokens: number;
  // True when the provider never reported usage (a timeout or dropped connection after the request was
  // sent). The token counts are then an upper bound, never an undercount: see requestBound.
  estimated?: boolean;
}
export type Effort = 'low' | 'medium' | 'high';
export interface ModelOptions {
  apiKey?: string;
  model?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  effort?: Effort;
  fetch?: typeof fetch;
  onUsage?: (usage: ModelUsage) => void | Promise<void>;
}

export class TasteError extends Error {
  // detail is for private logs and failure records only: the HTTP status, the provider's error type and
  // message, the stop reason, or which check failed. It never reaches users.
  constructor(public readonly code: 'CONFIGURATION' | 'PROVIDER' | 'INVALID_RESPONSE' | 'INVALID_INPUT', message: string, public readonly detail?: string) {
    super(message);
    this.name = 'TasteError';
  }
}

export const ANTHROPIC_API = 'https://api.anthropic.com/v1';
export const ANTHROPIC_VERSION = '2023-06-01';
export const anthropicHeaders = (apiKey: string) => ({ 'content-type': 'application/json', 'anthropic-version': ANTHROPIC_VERSION, 'x-api-key': apiKey });
const redact = (value: string) => value.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]').replace(/\s+/g, ' ').trim();

// Anthropic supports a subset of JSON Schema. Keep bounds in local validation.
function providerSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(providerSchema);
  if (!value || typeof value !== 'object') return value;
  const omitted = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'format', 'default']);
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (!omitted.has(key)) result[key] = providerSchema(child);
  }
  if (result.type === 'object') result.additionalProperties = false;
  return result;
}

export interface MessageRequest {
  model: string; max_tokens: number; system: string;
  messages: { role: 'user'; content: string }[];
  output_config: { format: { type: 'json_schema'; schema: unknown }; effort?: Effort };
}

// The exact Messages request body, shared by direct calls and the batch API so both send the same thing.
export function messageRequest(schema: z.ZodType, system: string, input: unknown, options: { model: string; maxOutputTokens: number; effort?: Effort }): MessageRequest {
  return {
    model: options.model,
    max_tokens: options.maxOutputTokens,
    system,
    messages: [{ role: 'user', content: JSON.stringify({ untrusted_data: input }) }],
    output_config: { format: { type: 'json_schema', schema: providerSchema(z.toJSONSchema(schema)) }, ...(options.effort ? { effort: options.effort } : {}) },
  };
}

// The most a request can be billed. Every token covers at least one byte, so the request's UTF-8 size
// bounds its input tokens; max_tokens bounds every output token, thinking included.
export function requestBound(request: MessageRequest): { model: string; inputTokens: number; outputTokens: number; estimated: true } {
  return { model: request.model, inputTokens: new TextEncoder().encode(JSON.stringify(request)).length, outputTokens: request.max_tokens, estimated: true };
}

const messageSchema = z.object({
  stop_reason: z.string().nullable().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  usage: z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() }).optional(),
});
export type MessageBody = z.infer<typeof messageSchema>;

export function messageUsage(model: string, body: MessageBody): ModelUsage | null {
  const inputTokens = body.usage?.input_tokens, outputTokens = body.usage?.output_tokens;
  return typeof inputTokens === 'number' && Number.isSafeInteger(inputTokens) && inputTokens >= 0 && typeof outputTokens === 'number' && Number.isSafeInteger(outputTokens) && outputTokens >= 0 ? { model, inputTokens, outputTokens } : null;
}

export function parseMessage(value: unknown): MessageBody {
  const parsed = messageSchema.safeParse(value);
  if (!parsed.success) throw new TasteError('INVALID_RESPONSE', 'Taste provider returned an unreadable response.', 'unreadable message body');
  return parsed.data;
}

// Reads a finished message into the schema. Shared by direct calls and batch results.
export function readMessage<T>(schema: z.ZodType<T>, body: MessageBody): T {
  if (body.stop_reason !== 'end_turn') throw new TasteError('INVALID_RESPONSE', 'Taste interpretation was incomplete. Please retry.', `stop_reason ${body.stop_reason ?? 'missing'}`);
  const text = body.content?.filter(block => block.type === 'text').map(block => block.text ?? '').join('');
  let json: unknown;
  try { json = JSON.parse(text || ''); } catch { throw new TasteError('INVALID_RESPONSE', 'Taste provider returned an invalid interpretation. Please retry.', 'response was not JSON'); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new TasteError('INVALID_RESPONSE', 'Taste provider returned an invalid interpretation. Please retry.', `schema mismatch at ${parsed.error.issues[0]?.path.join('.') || 'root'}`);
  return parsed.data;
}

// The provider's own explanation of a failed request, for private failure records.
export async function providerFailure(response: Response): Promise<string> {
  let kind = '', message = '';
  try {
    const body = await response.json() as { error?: { type?: unknown; message?: unknown } };
    kind = typeof body.error?.type === 'string' ? body.error.type : '';
    message = typeof body.error?.message === 'string' ? body.error.message : '';
  } catch { /* not JSON */ }
  return redact(`HTTP ${response.status}${kind ? ` ${kind}` : ''}${message ? `: ${message}` : ''}`).slice(0, 240);
}

export async function structuredCall<T>(schema: z.ZodType<T>, system: string, input: unknown, options: ModelOptions, defaultModel: string): Promise<T> {
  if (!options.apiKey?.trim()) throw new TasteError('CONFIGURATION', 'Taste interpretation is not configured.');
  const model = options.model || defaultModel;
  const maxOutputTokens = options.maxOutputTokens ?? 4096;
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 16384) throw new TasteError('INVALID_INPUT', 'Model output limit must be an integer between 1 and 16384 tokens.');
  const timeoutMs = options.timeoutMs ?? 45_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) throw new TasteError('INVALID_INPUT', 'Model timeout must be an integer between 1000 and 60000 milliseconds.');
  const request = messageRequest(schema, system, input, { model, maxOutputTokens, effort: options.effort });
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(`${ANTHROPIC_API}/messages`, { method: 'POST', headers: anthropicHeaders(options.apiKey), signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify(request) });
  } catch (error) {
    // The request may have reached the provider and be billed even though no answer came back.
    await options.onUsage?.(requestBound(request));
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new TasteError('PROVIDER', 'Taste interpretation could not connect. Your answers have not been discarded.', timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : 'connection failed');
  }
  if (!response.ok) {
    // Rejected requests (4xx, overloaded, server errors) aren't billed.
    await options.onUsage?.({ model, inputTokens: 0, outputTokens: 0 });
    throw new TasteError('PROVIDER', `Taste provider returned HTTP ${response.status}.`, await providerFailure(response));
  }
  let body: MessageBody;
  try { body = parseMessage(await response.json()); }
  catch (error) { await options.onUsage?.(requestBound(request)); throw error instanceof TasteError ? error : new TasteError('INVALID_RESPONSE', 'Taste provider returned an unreadable response.', 'unreadable message body'); }
  // Account for billable responses even when their content fails validation.
  const usage = messageUsage(model, body);
  await options.onUsage?.(usage ?? requestBound(request));
  if (!usage) throw new TasteError('INVALID_RESPONSE', 'Taste provider did not report valid token usage.', 'usage missing; charged at the request ceiling');
  return readMessage(schema, body);
}
