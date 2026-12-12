import type { AudioSocket } from '../../lib/audio';
import { formatCurrentDateTimeContext } from '../../../shared/conversation';
import { getMobileBridge } from '../mobileTypes';
import { OFFICE_VOICE_TOOL } from './aiProtocol';

export interface CodingOfficeTransportOptions {
  contextSummary: string;
  voiceName?: string;
  language?: string;
  projectName?: string;
}

/**
 * Dual-mode AudioSocket transport for AI Developer Office Phone Call:
 * - Native Android APK: acquires ephemeral Gemini Live token via bridge.startCodingLive
 *   and connects directly to BidiGenerateContentConstrained with office_workspace_action.
 * - Browser / Express Dev Server: connects to /coding-live WebSocket bridge and sends
 *   initial office workspace context snapshot on open.
 */
export class CodingOfficeTransport implements AudioSocket {
  readyState = 0;
  binaryType = 'blob';
  onopen: AudioSocket['onopen'] = null;
  onmessage: AudioSocket['onmessage'] = null;
  onerror: AudioSocket['onerror'] = null;
  onclose: AudioSocket['onclose'] = null;

  private socket: WebSocket | null = null;
  private nativeReady = false;
  private isNativeMode = false;
  private toolCalls = new Map<string, { id?: string; name: string }>();
  private id = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `office_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private receiveChain = Promise.resolve();
  private suppressTrailingTurnAudio = false;
  private readonly options: CodingOfficeTransportOptions;

  constructor(options: CodingOfficeTransportOptions) {
    this.options = options;
    const bridge = getMobileBridge();

    if (bridge?.startCodingLive) {
      this.isNativeMode = true;
      window.addEventListener('myraa:mobile-live', this.nativeEvent);
      this.timeout = setTimeout(() => {
        this.fail('Live voice timed out while connecting. Check network and Live model access.');
      }, 35000);
      bridge.startCodingLive(this.id, options.contextSummary.slice(0, 14_000));
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      voice: options.voiceName || 'Zephyr',
      language: options.language || 'en-US',
      project: options.projectName || 'Active Workspace',
    });
    const ws = new WebSocket(`${protocol}//${window.location.host}/coding-live?${params.toString()}`);
    this.socket = ws;

    ws.onopen = (ev) => {
      if (this.readyState === 3) {
        ws.close();
        return;
      }
      this.readyState = 1;
      try {
        ws.send(
          JSON.stringify({
            type: 'office_init',
            context: this.options.contextSummary.slice(0, 18_000),
          }),
        );
      } catch {
        /* ignore */
      }
      this.onopen?.(ev);
    };

    ws.onmessage = (ev) => {
      if (this.readyState === 3) return;
      this.onmessage?.(ev);
    };

    ws.onerror = (ev) => {
      if (this.readyState === 3) return;
      this.onerror?.(ev);
    };

    ws.onclose = (ev) => {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.(ev);
    };
  }

  private packet(value: unknown) {
    if (this.readyState !== 3) {
      this.onmessage?.({ data: JSON.stringify(value) });
    }
  }

  private fail(message: string) {
    this.packet({ type: 'error', error: message });
    this.close();
  }

  private nativeEvent = (event: Event) => {
    const value = (event as CustomEvent).detail;
    if (!value || value.id !== this.id || this.readyState === 3) return;
    if (value.type === 'live-error') {
      this.fail(value.message || 'AI Developer Voice Call could not start.');
      return;
    }
    if (value.type !== 'live-token' || this.socket) return;
    if (
      typeof value.token !== 'string' ||
      !value.token.startsWith('auth_tokens/') ||
      !/^[A-Za-z0-9._-]{1,100}$/.test(value.model)
    ) {
      this.fail('Live session token was invalid. Please reconnect.');
      return;
    }

    const socket = new WebSocket(
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' +
        encodeURIComponent(value.token),
    );
    this.socket = socket;

    socket.onopen = () => {
      if (this.readyState === 3) {
        socket.close();
        return;
      }
      this.readyState = 1;
      const baseInstruction =
        value.instruction ||
        'You are DARK MASK AI — LEAD DEVELOPER inside the AI Developer Office. Speak naturally, never read full source files aloud, and use office_workspace_action to create, edit, delete, rename, build, or inspect project files. For small follow-up tweaks (like resizing a button or changing a color), read the same file first and make a targeted surgical edit preserving unrelated code, then summarize in one short sentence and ask "What should I do next?".';
      const snapshotBlock = this.options.contextSummary
        ? `\n\n[ACTIVE PROJECT WORKSPACE]\n${this.options.contextSummary.slice(0, 14_000)}`
        : '';

      socket.send(
        JSON.stringify({
          setup: {
            model: 'models/' + value.model,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: value.voice || this.options.voiceName || 'Zephyr',
                  },
                },
              },
            },
            realtimeInputConfig: {
              automaticActivityDetection: {
                startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
                endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
                prefixPaddingMs: 100,
                silenceDurationMs: 260,
              },
            },
            systemInstruction: {
              parts: [{ text: `${formatCurrentDateTimeContext()}\n${baseInstruction}${snapshotBlock}` }],
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: [OFFICE_VOICE_TOOL] }],
          },
        }),
      );
      this.onopen?.({});
    };

    socket.onmessage = (event) => {
      this.receiveChain = this.receiveChain
        .then(async () => {
          if (this.readyState === 3) return;
          const raw = typeof event.data === 'string' ? event.data : await (event.data as Blob).text();
          const data = JSON.parse(raw);
          if (data.error) {
            const detail =
              typeof data.error?.message === 'string' && data.error.message.trim()
                ? ` (${data.error.message.trim().slice(0, 120)})`
                : '';
            this.fail(`Gemini Live rejected the voice call${detail}. Check your API key & Live model.`);
            return;
          }
          if (data.setupComplete) {
            this.nativeReady = true;
            if (this.timeout) {
              clearTimeout(this.timeout);
              this.timeout = null;
            }
            this.packet({ type: 'status', status: 'connected' });
          }
          for (const call of data.toolCall?.functionCalls || []) {
            const callId = call.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
            if (this.toolCalls.has(callId)) continue;
            if (this.toolCalls.size >= 160) {
              this.fail('Too many tool operations in one call. Reconnect to continue.');
              return;
            }
            this.toolCalls.set(callId, { id: call.id, name: call.name });
            this.packet({ type: 'toolCall', callId, name: call.name, args: call.args || {} });
          }
          const content = data.serverContent;
          if (content?.interrupted) {
            this.suppressTrailingTurnAudio = true;
            this.packet({ type: 'interrupted' });
          }
          if (content?.inputTranscription?.text) {
            this.suppressTrailingTurnAudio = false;
            this.packet({ type: 'transcription', role: 'user', text: content.inputTranscription.text });
          }
          if (content?.outputTranscription?.text) {
            this.suppressTrailingTurnAudio = false;
            this.packet({ type: 'transcription', role: 'model', text: content.outputTranscription.text });
          }
          for (const part of content?.modelTurn?.parts || []) {
            if (part.inlineData?.mimeType?.startsWith('audio/pcm') && part.inlineData.data) {
              if (!this.suppressTrailingTurnAudio) {
                this.packet({ type: 'audio', audio: part.inlineData.data });
              }
            }
          }
          if (content?.turnComplete) {
            this.suppressTrailingTurnAudio = false;
            this.packet({ type: 'turnComplete' });
          }
          if (data.goAway) {
            this.fail('Voice call session ended by server. Tap Start Voice Call to reconnect.');
          }
        })
        .catch(() => {
          this.fail('Voice call received an unreadable packet. Reconnect to continue.');
        });
    };

    socket.onerror = () => {
      this.fail('Live Developer Voice Call connection failed. Check your internet connection.');
    };

    socket.onclose = (event) => {
      if (this.readyState === 3) return;
      if (event.code !== 1000) {
        const reason =
          typeof event.reason === 'string' && event.reason.trim()
            ? `: ${event.reason.trim().slice(0, 100)}`
            : '';
        this.fail(`Voice call disconnected (code ${event.code}${reason}).`);
      } else {
        this.packet({ type: 'status', status: 'session_closed' });
        this.close();
      }
    };
  };

  send(raw: string) {
    if (this.readyState !== 1 || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    if (!this.isNativeMode) {
      this.socket.send(raw);
      return;
    }
    if (!this.nativeReady) return;
    const data = JSON.parse(raw);
    if (data.audio) {
      this.socket.send(
        JSON.stringify({
          realtimeInput: { audio: { data: data.audio, mimeType: 'audio/pcm;rate=16000' } },
        }),
      );
    } else if (data.type === 'audioStreamEnd') {
      this.socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    } else if (data.type === 'text' && data.text) {
      this.socket.send(JSON.stringify({ realtimeInput: { text: data.text } }));
    } else if (data.type === 'toolResponse') {
      const call = this.toolCalls.get(data.id);
      if (call && call.name === data.name) {
        this.socket.send(
          JSON.stringify({
            toolResponse: {
              functionResponses: [
                {
                  ...(call.id ? { id: call.id } : {}),
                  name: call.name,
                  response: data.output,
                },
              ],
            },
          }),
        );
      }
    }
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.nativeReady = false;
    this.suppressTrailingTurnAudio = false;
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    window.removeEventListener('myraa:mobile-live', this.nativeEvent);
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      try {
        this.socket.close();
      } catch {
        /* ignore */
      }
      this.socket = null;
    }
    if (this.isNativeMode) {
      getMobileBridge()?.endLive?.();
    }
  }
}
