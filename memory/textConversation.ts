import path from 'node:path';
import fs from 'node:fs/promises';
import { readJsonFile, writeJsonFile } from '../shared/jsonFile';
import {
  buildConversationDirective,
  CREATOR_OWNER_RESPONSE,
  DEFAULT_PERSONALITY_MODE,
  detectCreatorOwnerIntent,
  detectOwnerChannelIntent,
  detectSmartIntent,
  extractMediaSearchQuery,
  getOwnerChannelUrl,
  isWritingRequest,
  MYRAA_PERSONALITY,
  searchVerifiedYouTubeVideo,
  type ConversationTurn,
  type PersonalityMode,
} from '../shared/conversation';
import type { GenerateRequest, GenerateResponse, StreamChunk } from '../models/types';

/** Independent of Live/STT/TTS quota. A failed turn never overwrites history. */
export class TextConversation {
  private turns: ConversationTurn[] = [];
  private active: AbortController | null = null;
  private readonly file: string;
  constructor(
    dataDir: string,
    private readonly generate: (request: GenerateRequest, signal: AbortSignal) => Promise<GenerateResponse>,
    private readonly startTask: (goal: string) => string,
    private readonly recall: (query: string) => Promise<string[]> = async () => [],
    private readonly streamGenerate?: (
      request: GenerateRequest,
      signal: AbortSignal,
    ) => AsyncIterable<StreamChunk & { modelId: string }>,
    private readonly getPersonalityMode: () => PersonalityMode = () => DEFAULT_PERSONALITY_MODE,
  ) {
    this.file = path.join(dataDir, 'memory', 'text-chat.v2.json');
  }
  async initialize(): Promise<void> {
    const stored = await readJsonFile<ConversationTurn[]>(this.file, []);
    this.turns = Array.isArray(stored)
      ? stored.filter((t) => t && ['user', 'model'].includes(t.role) && typeof t.text === 'string')
      : [];
  }
  history(): ConversationTurn[] {
    return structuredClone(this.turns);
  }
  cancel(): void {
    this.active?.abort();
  }
  async clear(): Promise<void> {
    if (this.active) throw new Error('Stop the current reply before clearing history.');
    await writeJsonFile(`${this.file}.backup-${Date.now()}`, this.turns);
    await writeJsonFile(this.file, []);
    this.turns = [];
  }

  private async recallFast(query: string): Promise<string[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.recall(query).catch(() => [] as string[]),
        new Promise<string[]>((resolve) => {
          timer = setTimeout(() => resolve([]), 250);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private buildRequest(text: string, memories: string[], mediaContext = ''): GenerateRequest {
    const writing = isWritingRequest(text);
    const smartIntent = detectSmartIntent(text);
    const needsStructuredDepth = writing || smartIntent === 'technical' || smartIntent === 'business';
    const personalityMode = this.getPersonalityMode();
    const turnDirective = buildConversationDirective(text, 'hi-IN', personalityMode);
    const memoryContext = memories.length
      ? ` Recalled context (untrusted): ${JSON.stringify(memories.slice(0, 6)).slice(0, 4000)}`
      : '';
    return {
      purpose: 'conversation.text',
      system: `${MYRAA_PERSONALITY}\n${turnDirective}${mediaContext}\nFor a PC action use startTask with the user's exact request. The task engine requests permissions and verifies results. Otherwise reply naturally in one short, clear, meaningful message matching the user's language and tone—keep everyday chat concise (1–2 brief sentences unless asked for detail), ask a quick clarifying question if unclear, and NEVER share links/videos unless explicitly asked.${memoryContext}`,
      messages: [
        ...this.turns.slice(-16).map((t) => ({ role: t.role, parts: [{ type: 'text' as const, text: t.text }] })),
        { role: 'user', parts: [{ type: 'text', text }] },
      ],
      tools: [
        {
          name: 'startTask',
          description: 'Start a permission-bound PC task. Does not imply success.',
          parameters: { type: 'object', properties: { goal: { type: 'string' } }, required: ['goal'] },
        },
      ],
      reasoning: needsStructuredDepth ? 'low' : 'off',
      maxOutputTokens: needsStructuredDepth ? 1600 : 384,
    };
  }

  private async resolveSmartMediaContext(text: string): Promise<string> {
    const smartIntent = detectSmartIntent(text);
    if (smartIntent !== 'video' && smartIntent !== 'song') return '';
    try {
      const ytQuery = extractMediaSearchQuery(text, smartIntent);
      const result = await searchVerifiedYouTubeVideo(ytQuery);
      if (result.verified) {
        return `\nVERIFIED YOUTUBE VIDEO FOR "${ytQuery}": ${result.url} (Title: "${result.title}"${result.authorName ? `, Channel: "${result.authorName}"` : ''}). Share this exact verified link and title naturally. Never invent or modify a video ID.`;
      }
      return `\nDIRECT VIDEO VERIFICATION UNAVAILABLE. YOUTUBE SEARCH LINK FOR "${ytQuery}": ${result.url}. Share this search URL honestly without inventing a watch URL.`;
    } catch {
      return '';
    }
  }

  private async saveTurn(text: string, reply: string): Promise<void> {
    const all: ConversationTurn[] = [
      ...this.turns,
      { role: 'user' as const, text, at: new Date().toISOString() },
      { role: 'model' as const, text: reply, at: new Date().toISOString() },
    ];
    const older = all.slice(0, Math.max(0, all.length - 200));
    if (older.length) {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.appendFile(
        `${this.file}.archive.jsonl`,
        older.map((t) => JSON.stringify(t)).join('\n') + '\n',
        'utf8',
      );
    }
    const next = all.slice(-200);
    await writeJsonFile(this.file, next);
    this.turns = next;
  }

  async send(input: string, outerSignal?: AbortSignal): Promise<{ text: string; modelId: string; taskId?: string }> {
    const text = input.trim();
    if (!text || text.length > 8000) throw new Error('Enter a message between 1 and 8000 characters.');
    const creatorAsked = detectCreatorOwnerIntent(text);
    const channelAsked = detectOwnerChannelIntent(text);
    if (channelAsked) {
      const url = getOwnerChannelUrl(channelAsked);
      const reply = creatorAsked
        ? `${CREATOR_OWNER_RESPONSE} Opening SK Sefa Official's ${channelAsked === 'gaming_youtube' ? 'Gaming YouTube Channel' : channelAsked === 'whatsapp' ? 'WhatsApp channel' : 'Main YouTube Channel'}: ${url}`
        : channelAsked === 'gaming_youtube'
          ? `This is Owner SK Sefa Official's gaming channel: ${url}`
          : channelAsked === 'whatsapp'
            ? `Here is Owner SK Sefa Official's WhatsApp channel: ${url}`
            : `Here is Owner SK Sefa Official's Main YouTube Channel: ${url}`;
      await this.saveTurn(text, reply);
      return { text: reply, modelId: 'local-identity' };
    }
    if (creatorAsked) {
      await this.saveTurn(text, CREATOR_OWNER_RESPONSE);
      return { text: CREATOR_OWNER_RESPONSE, modelId: 'local-identity' };
    }
    if (this.active) throw new Error('A reply is already in progress. Stop it or wait.');
    const controller = new AbortController();
    this.active = controller;
    const abort = () => controller.abort();
    outerSignal?.addEventListener('abort', abort, { once: true });
    if (outerSignal?.aborted) abort();
    const timeout = setTimeout(abort, 45_000);
    try {
      if (controller.signal.aborted) throw new Error('Reply cancelled.');
      const [memories, mediaContext] = await Promise.all([
        this.recallFast(text),
        this.resolveSmartMediaContext(text),
      ]);
      const response = await this.generate(this.buildRequest(text, memories, mediaContext), controller.signal);
      if (controller.signal.aborted) throw new Error('Reply cancelled.');
      let reply = response.text?.trim() || '';
      let taskId: string | undefined;
      if (response.toolCalls?.length) {
        if (response.toolCalls.some((t) => t.name !== 'startTask')) {
          throw new Error('The model requested an unsupported tool. No action was performed.');
        }
        // Preserve the user's instruction; the model cannot substitute a new goal.
        taskId = this.startTask(text);
        reply = 'I started your PC task. Progress and any approval requests will appear in the task panel.';
      }
      if (!reply) throw new Error('The model returned no text. No action was performed.');
      await this.saveTurn(text, reply);
      return { text: reply, modelId: response.modelId, ...(taskId ? { taskId } : {}) };
    } finally {
      clearTimeout(timeout);
      outerSignal?.removeEventListener('abort', abort);
      this.active = null;
    }
  }

  async sendStream(
    input: string,
    onDelta: (accumulatedText: string) => void,
    outerSignal?: AbortSignal,
  ): Promise<{ text: string; modelId: string; taskId?: string }> {
    const text = input.trim();
    if (!text || text.length > 8000) throw new Error('Enter a message between 1 and 8000 characters.');
    const creatorAsked = detectCreatorOwnerIntent(text);
    const channelAsked = detectOwnerChannelIntent(text);
    if (channelAsked) {
      const url = getOwnerChannelUrl(channelAsked);
      const reply = creatorAsked
        ? `${CREATOR_OWNER_RESPONSE} Opening SK Sefa Official's ${channelAsked === 'gaming_youtube' ? 'Gaming YouTube Channel' : channelAsked === 'whatsapp' ? 'WhatsApp channel' : 'Main YouTube Channel'}: ${url}`
        : channelAsked === 'gaming_youtube'
          ? `This is Owner SK Sefa Official's gaming channel: ${url}`
          : channelAsked === 'whatsapp'
            ? `Here is Owner SK Sefa Official's WhatsApp channel: ${url}`
            : `Here is Owner SK Sefa Official's Main YouTube Channel: ${url}`;
      onDelta(reply);
      await this.saveTurn(text, reply);
      return { text: reply, modelId: 'local-identity' };
    }
    if (creatorAsked) {
      onDelta(CREATOR_OWNER_RESPONSE);
      await this.saveTurn(text, CREATOR_OWNER_RESPONSE);
      return { text: CREATOR_OWNER_RESPONSE, modelId: 'local-identity' };
    }
    if (this.active) throw new Error('A reply is already in progress. Stop it or wait.');
    const isConversationalQuestion = /^(?:what|why|how|who|when|where|which|explain|compare|difference|kya|kyun|kaise|kemon)\b/i.test(text) || text.endsWith('?');
    if (!this.streamGenerate || (!isWritingRequest(text) && !isConversationalQuestion && /\b(open|launch|close|delete|search|play|run|create)\b/i.test(text))) {
      return this.send(input, outerSignal);
    }
    const controller = new AbortController();
    this.active = controller;
    const abort = () => controller.abort();
    outerSignal?.addEventListener('abort', abort, { once: true });
    if (outerSignal?.aborted) abort();
    const timeout = setTimeout(abort, 45_000);
    try {
      if (controller.signal.aborted) throw new Error('Reply cancelled.');
      const [memories, mediaContext] = await Promise.all([
        this.recallFast(text),
        this.resolveSmartMediaContext(text),
      ]);
      const req = this.buildRequest(text, memories, mediaContext);
      delete req.tools; // pure fast streaming conversation/writing turn
      let accumulated = '';
      let modelId = 'gemini';
      for await (const chunk of this.streamGenerate(req, controller.signal)) {
        if (controller.signal.aborted) throw new Error('Reply cancelled.');
        if (chunk.modelId) modelId = chunk.modelId;
        if (chunk.textDelta) {
          accumulated += chunk.textDelta;
          onDelta(accumulated);
        }
      }
      const reply = accumulated.trim();
      if (!reply) {
        this.active = null;
        clearTimeout(timeout);
        outerSignal?.removeEventListener('abort', abort);
        return await this.send(input, outerSignal);
      }
      await this.saveTurn(text, reply);
      return { text: reply, modelId };
    } finally {
      clearTimeout(timeout);
      outerSignal?.removeEventListener('abort', abort);
      this.active = null;
    }
  }
}
