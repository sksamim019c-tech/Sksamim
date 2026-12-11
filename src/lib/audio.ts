/**
 * Audio handling utility for Myraa Live API Voice stream.
 * Handles:
 * - 16kHz layout sampling for microphone stream.
 * - Raw Little Endian Int16 PCM translation.
 * - 24kHz layout output sampling for model voice playback.
 * - Gapless double-buffer queue scheduler.
 * - Interrupt signal immediate stop.
 * - Input & Output AnalyserNodes for real-time waveform visuals.
 */

import {
  evaluateNearFieldVoice,
  extractSpeakerSample,
  verifySpeakerMatch,
  type OnDeviceSpeakerProfile,
} from "../mobile/coding/speakerProfile";

export type LiveState = "disconnected" | "connecting" | "listening" | "speaking";

// PCM Conversion Helper: converts Float32Array [-1.0, 1.0] to signed Int16 Raw PCM Little Endian
function floatTo16BitPCM(input: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  let offset = 0;
  for (let i = 0; i < input.length; i++, offset += 2) {
    let s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return buffer;
}

/**
 * Resamples browser/WebView microphone buffers down to 16kHz linear PCM when
 * hardware/WebView ignores { sampleRate: 16000 } and opens at 44.1kHz or 48kHz.
 */
export function downsampleFloatTo16kHz(samples: Float32Array, sourceRate: number): Float32Array {
  const targetRate = 16000;
  if (!Number.isFinite(sourceRate) || sourceRate <= 0 || Math.abs(sourceRate - targetRate) < 100) {
    return samples;
  }
  if (sourceRate < targetRate) {
    const outLength = Math.max(1, Math.round((samples.length * targetRate) / sourceRate));
    const result = new Float32Array(outLength);
    const ratio = (samples.length - 1) / Math.max(1, outLength - 1);
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(samples.length - 1, i0 + 1);
      const frac = pos - i0;
      result[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
    }
    return result;
  }
  const ratio = sourceRate / targetRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(outLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLength) {
    const nextOffsetBuffer = Math.min(samples.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += samples[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

/**
 * Streaming pitch shifter that raises pitch by `ratio` without changing speed
 * (lip-sync and timing are kept). A single read head plays the delay line a
 * little faster than real time; when it catches up with the newest audio it
 * jumps back by the lag whose waveform matches best (pitch-period aligned)
 * and crossfades for 5 ms. Only one copy of the voice is audible at a time,
 * so there is no doubling or echo (the comb effect of two free-running heads).
 * State carries across chunks, so chunk boundaries stay seamless.
 */
export class PitchShifter {
  private readonly N = 8192;
  private readonly buf = new Float32Array(8192);
  private written = 0;
  private rp: number;
  private fadeFrom = 0;
  private fadeLeft = 0;
  private readonly W: number; // match window
  private readonly X: number; // crossfade length
  private readonly minLag: number;
  private readonly maxLag: number;
  private readonly minDelay: number;

  constructor(private readonly ratio: number, sampleRate = 24000) {
    const s = sampleRate / 24000;
    this.W = Math.round(240 * s); // 10 ms
    this.X = Math.round(120 * s); // 5 ms
    this.minLag = Math.round(240 * s);
    this.maxLag = Math.round(720 * s); // 30 ms
    this.minDelay = Math.round(400 * s);
    this.rp = -(this.minDelay + this.maxLag);
  }

  private at(pos: number): number {
    const i = Math.floor(pos);
    const f = pos - i;
    const a = i >= 0 && i < this.written ? this.buf[i % this.N] : 0;
    const b = i + 1 >= 0 && i + 1 < this.written ? this.buf[(i + 1) % this.N] : 0;
    return a + (b - a) * f;
  }

  /** Jump the head back by the best-matching lag and start a crossfade. */
  private splice(): void {
    const base = Math.floor(this.rp);
    let best = this.minLag;
    let bestScore = -Infinity;
    for (let lag = this.minLag; lag <= this.maxLag; lag += 2) {
      let dot = 0;
      let energy = 1e-9;
      for (let k = 0; k < this.W; k += 2) {
        const a = this.at(base + k);
        const b = this.at(base - lag + k);
        dot += a * b;
        energy += b * b;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        best = lag;
      }
    }
    this.fadeFrom = this.rp;
    this.rp -= best;
    this.fadeLeft = this.X;
  }

  process(input: Float32Array): Float32Array {
    const out = new Float32Array(input.length);
    for (let n = 0; n < input.length; n++) {
      this.buf[this.written % this.N] = input[n];
      this.written++;
      let y: number;
      if (this.fadeLeft > 0) {
        const t = 1 - this.fadeLeft / this.X;
        y = this.at(this.fadeFrom) * (1 - t) + this.at(this.rp) * t;
        this.fadeFrom += this.ratio;
        this.fadeLeft--;
      } else {
        y = this.at(this.rp);
      }
      out[n] = y;
      this.rp += this.ratio;
      if (this.fadeLeft === 0 && this.written - this.rp < this.minDelay) this.splice();
    }
    return out;
  }
}

// Float conversion helper: converts signed Int16 array buffer to Float32Array [-1.0, 1.0]
function pcm16ToFloats(uint8Array: Uint8Array): Float32Array {
  const int16 = new Int16Array(
    uint8Array.buffer,
    uint8Array.byteOffset,
    uint8Array.byteLength / 2
  );
  const floats = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    floats[i] = int16[i] / 32768.0;
  }
  return floats;
}

// Convert ArrayBuffer to Base64 String
function base64ArrayBuffer(arrayBuffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(arrayBuffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

// Convert Base64 string to Uint8Array
function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export interface AudioSocket {
  readyState: number;
  binaryType: string;
  onopen: ((event: any) => void) | null;
  onmessage: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onclose: ((event: any) => void) | null;
  send(data: string): void;
  close(): void;
}
export interface AudioConnection { createSocket(): AudioSocket; pitch?: number; deviceId?: string; }

export class MyraaAudioSession {
  private ws: AudioSocket | null = null;
  
  // Audios contexts (separate to match exact required sample rates)
  private inputAudioCtx: AudioContext | null = null;
  private outputAudioCtx: AudioContext | null = null;
  
  // Audio sources & processors
  private micStream: MediaStream | null = null;
  private micSourceNode: MediaStreamAudioSourceNode | null = null;
  private micHighPassNode: BiquadFilterNode | null = null;
  private micProcessorNode: ScriptProcessorNode | null = null;
  private ambientNoiseFloor = 0.003;
  private preRollChunks: string[] = [];
  private readonly maxPreRollChunks = 5;
  
  // Visualisers
  public inputAnalyser: AnalyserNode | null = null;
  public outputAnalyser: AnalyserNode | null = null;
  private outputGainNode: GainNode | null = null;
  private pitchShifter: PitchShifter | null = null;
  
  // Buffering / Playback details
  private nextStartTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];
  private userSpeaking = false;
  private voiceFrames = 0;
  private lastVoiceAt = 0;
  private outputSpeechStartedAt = 0;
  private interruptedIgnoreUntil = 0;
  private readonly voiceThreshold = 0.0085;
  private readonly voiceStartFrames = 1;
  private voiceStopDelayMs = 220;
  private readonly bargeInGuardMs = 240;
  private readonly bargeInStartFrames = 2;
  private readonly bargeInVoiceThreshold = 0.034;
  private onlyMyVoiceProfile: OnDeviceSpeakerProfile | null = null;
  private onSpeakerRejected?: (reason: string) => void;
  
  // State Callbacks
  private onStateChange: (state: LiveState) => void;
  private onTranscription: (role: "user" | "model", text: string) => void;
  private onTurnComplete?: () => void;
  private onToolCall: (name: string, args: any, callback: (result: any) => void) => void;
  private onError: (error: string) => void;
  private onMemorySync?: (memories: any[]) => void;
  private onScreenVisionState?: (state: "idle" | "capturing" | "ready" | "error", info: { activeWindow?: string | null; error?: string | null }) => void;
  private onOpenUrl?: (url: string) => void;
  
  private connection?: AudioConnection;
  private currentState: LiveState = "disconnected";
  private isActivated = false;
  private useMicrophone = true;
  private liveReady = false;
  private outputReady = false;
  private micReady = false;
  private pendingTextMessages: string[] = [];

  constructor(handlers: {
    onStateChange: (state: LiveState) => void;
    onTranscription: (role: "user" | "model", text: string) => void;
    onTurnComplete?: () => void;
    onToolCall: (name: string, args: any, callback: (result: any) => void) => void;
    onError: (error: string) => void;
    onMemorySync?: (memories: any[]) => void;
    onScreenVisionState?: (state: "idle" | "capturing" | "ready" | "error", info: { activeWindow?: string | null; error?: string | null }) => void;
    onOpenUrl?: (url: string) => void;
    onSpeakerRejected?: (reason: string) => void;
    onlyMyVoiceProfile?: OnDeviceSpeakerProfile | null;
    voiceStopDelayMs?: number;
    connection?: AudioConnection;
  }) {
    this.connection = handlers.connection;
    this.onStateChange = handlers.onStateChange;
    this.onTranscription = handlers.onTranscription;
    this.onTurnComplete = handlers.onTurnComplete;
    this.onToolCall = handlers.onToolCall;
    this.onError = handlers.onError;
    this.onMemorySync = handlers.onMemorySync;
    this.onScreenVisionState = handlers.onScreenVisionState;
    this.onOpenUrl = handlers.onOpenUrl;
    this.onSpeakerRejected = handlers.onSpeakerRejected;
    this.onlyMyVoiceProfile = handlers.onlyMyVoiceProfile ?? null;
    if (typeof handlers.voiceStopDelayMs === "number" && handlers.voiceStopDelayMs >= 160) {
      this.voiceStopDelayMs = handlers.voiceStopDelayMs;
    }
  }

  public setOnlyMyVoiceProfile(profile: OnDeviceSpeakerProfile | null) {
    this.onlyMyVoiceProfile = profile;
  }

  private setState(state: LiveState) {
    this.currentState = state;
    this.onStateChange(state);
  }

  public getState(): LiveState {
    return this.currentState;
  }

  /**
   * Pushes a compressed JPEG base64 screenshot frame directly to the live WebSocket server.
   */
  public sendVideoFrame(
    base64Data: string,
    metadata: { changeScore?: number; heartbeat?: boolean } = {},
  ) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentState !== "disconnected") {
      this.ws.send(JSON.stringify({ type: "video", video: base64Data, ...metadata }));
    }
  }

  /** Mute or unmute live microphone tracks without tearing down the call session. */
  public setMicMuted(muted: boolean) {
    if (!this.micStream) return;
    this.micStream.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    if (muted) {
      this.userSpeaking = false;
      this.voiceFrames = 0;
    }
  }

  /** Mute or unmute speaker output gain without dropping the call session. */
  public setSpeakerMuted(muted: boolean) {
    if (this.outputGainNode) {
      this.outputGainNode.gain.value = muted ? 0 : 1.1;
    }
  }

  /** Immediately interrupt and flush active AI speech playback (manual barge-in). */
  public interruptPlayback() {
    if (this.currentState === "speaking" || this.activeSources.length > 0) {
      this.emitConversationEvent("user_interrupted_myraa");
      this.handleInterruption();
    }
  }

  /** Queue typed input; it is flushed once Gemini Live is ready. */
  public sendText(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;

    if (this.currentState === "speaking") {
      this.emitConversationEvent("user_interrupted_myraa");
      this.handleInterruption();
    }

    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.liveReady &&
      this.outputReady &&
      this.currentState !== "disconnected"
    ) {
      this.ws.send(JSON.stringify({ type: "text", text: trimmed }));
      return;
    }
    this.pendingTextMessages.push(trimmed);
  }

  private flushPendingTextMessages() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.liveReady || !this.outputReady) return;
    for (const text of this.pendingTextMessages.splice(0)) {
      this.ws.send(JSON.stringify({ type: "text", text }));
    }
  }

  private maybeEnterListeningState() {
    if (!this.isActivated || !this.liveReady || !this.outputReady) return;
    if (this.useMicrophone && !this.micReady) return;
    if (this.currentState === "connecting") {
      this.setState("listening");
    }
    this.flushPendingTextMessages();
  }

  // Voice mode requests a microphone; typed mode keeps audio responses without one.
  public async connect(useMicrophone = true) {
    if (this.isActivated) return;
    this.isActivated = true;
    this.useMicrophone = useMicrophone;
    this.setState("connecting");

    try {
      if (useMicrophone && !this.connection) {
        const response = await fetch('/api/permissions');
        if (!response.ok) throw new Error('Could not check microphone permissions. Text chat is still available.');
        const permissions = await response.json();
        if (permissions?.policy?.capabilities?.ACCESS_MICROPHONE?.decision === 'deny') throw new Error('Microphone access is denied in MYRAA permissions. You can keep using text.');
        if (!this.isActivated) return;
      }
      // 1. Establish custom WebSocket server bridge
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      this.ws = this.connection?.createSocket() ?? new WebSocket(`${protocol}//${window.location.host}/live`);
      this.ws.binaryType = "blob";

      this.ws.onopen = async () => {
        console.log("[Myraa] Connected to server side WS bridge");
        try {
          // Guard against early user disconnect during connection setup
          if (!this.isActivated) return;

          // Safe, cross-browser AudioContext initialization
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          if (!AudioContextClass) {
            throw new Error("Holographic audio link unsupported: Web Audio API missing in browser.");
          }

          this.inputAudioCtx = new AudioContextClass({ sampleRate: 16000 });
          this.outputAudioCtx = new AudioContextClass({ sampleRate: 24000 });

          // Ensure Audio Contexts are active and resumed to bypass browser security blocks
          if (this.inputAudioCtx.state === "suspended") {
            await this.inputAudioCtx.resume().catch(() => {});
          }
          if (this.outputAudioCtx.state === "suspended") {
            await this.outputAudioCtx.resume().catch(() => {});
          }
          
          // Balanced output headroom & gentle leveling so natural Live voices stay warm and unclipped
          this.outputGainNode = this.outputAudioCtx.createGain();
          this.outputGainNode.gain.value = 1.1;
          const compressor = this.outputAudioCtx.createDynamicsCompressor();
          compressor.threshold.value = -10;
          compressor.knee.value = 12;
          compressor.ratio.value = 2.5;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.15;
          this.outputAnalyser = this.outputAudioCtx.createAnalyser();
          this.outputAnalyser.fftSize = 256;
          this.outputAnalyser.smoothingTimeConstant = 0.8;
          
          this.outputGainNode.connect(compressor);
          compressor.connect(this.outputAnalyser);
          this.outputAnalyser.connect(this.outputAudioCtx.destination);
          this.outputReady = true;
          this.maybeEnterListeningState();
          // Optional pitch lift (Settings → Voice → Voice pitch).
          this.pitchShifter = null;
          if (this.connection) {
            const semitones = this.connection.pitch || 0;
            this.pitchShifter = semitones > 0 ? new PitchShifter(Math.pow(2, Math.min(5, semitones) / 12)) : null;
          } else void fetch("/api/app-settings")
            .then((r) => (r.ok ? r.json() : null))
            .then((s) => {
              const semitones = Number(s?.voice?.pitch) || 0;
              this.pitchShifter = semitones > 0 ? new PitchShifter(Math.pow(2, Math.min(5, semitones) / 12)) : null;
            })
            .catch(() => undefined);

          if (!this.useMicrophone) {
            this.maybeEnterListeningState();
            return;
          }

          // Obtain the user microphone. Some embedded preview browsers do not
          // expose getUserMedia even though the main UI itself renders normally.
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
              "Microphone access is unavailable in this browser. Open MYRAA in Chrome at http://localhost:3000 and allow microphone access.",
            );
          }
          const micId = this.connection?.deviceId;
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...(micId ? { deviceId: { ideal: micId } } : {}),
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          });

          // Safeguard: Check if we disconnected while waiting for user to grant mic permissions
          if (!this.isActivated || !this.inputAudioCtx || !this.outputAudioCtx) {
            stream.getTracks().forEach((track) => {
              try {
                track.stop();
              } catch (e) {}
            });
            return;
          }

          this.micStream = stream;

          // Setup custom input Analyser + 95Hz high-pass noise reduction filter
          this.inputAnalyser = this.inputAudioCtx.createAnalyser();
          this.inputAnalyser.fftSize = 256;

          this.micSourceNode = this.inputAudioCtx.createMediaStreamSource(this.micStream);
          this.micHighPassNode = this.inputAudioCtx.createBiquadFilter();
          this.micHighPassNode.type = "highpass";
          this.micHighPassNode.frequency.value = 95;
          this.micHighPassNode.Q.value = 0.707;

          this.micSourceNode.connect(this.micHighPassNode);
          this.micHighPassNode.connect(this.inputAnalyser);

          // Stream input PCM 16-bit to WS with low capture latency
          const captureBufferSize = this.inputAudioCtx.sampleRate <= 24000 ? 512 : 1024;
          this.micProcessorNode = this.inputAudioCtx.createScriptProcessor(captureBufferSize, 1, 1);
          this.micHighPassNode.connect(this.micProcessorNode);
          this.micProcessorNode.connect(this.inputAudioCtx.destination);

          this.micProcessorNode.onaudioprocess = (e) => {
            if (this.currentState === "disconnected" || this.currentState === "connecting") return;
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

            const rawChannelData = e.inputBuffer.getChannelData(0);
            const sourceRate = this.inputAudioCtx?.sampleRate || 16000;
            const channelData = downsampleFloatTo16kHz(rawChannelData, sourceRate);
            const wasSpeaking = this.userSpeaking;
            const shouldForwardMicrophone = this.updateVoiceActivity(channelData);

            // Convert to base64 Int16 Little Endian PCM
            const pcmBuffer = floatTo16BitPCM(channelData);
            const base64 = base64ArrayBuffer(pcmBuffer);

            if (!shouldForwardMicrophone) {
              // If the user just stopped speaking, flush this trailing frame and signal
              // audioStreamEnd so Gemini Live immediately commits end-of-turn and replies fast.
              if (wasSpeaking) {
                this.ws.send(JSON.stringify({ audio: base64 }));
                this.ws.send(JSON.stringify({ type: "audioStreamEnd" }));
                this.preRollChunks = [];
                return;
              }
              // Retain a short pre-roll window only while MYRAA is quiet so the first
              // syllable is never clipped when speech begins, without streaming silence/noise.
              const myraaOutputActive = this.currentState === "speaking" || this.activeSources.length > 0;
              if (!myraaOutputActive) {
                this.preRollChunks.push(base64);
                if (this.preRollChunks.length > this.maxPreRollChunks) {
                  this.preRollChunks.shift();
                }
              } else {
                this.preRollChunks = [];
              }
              return;
            }

            if (!wasSpeaking && this.preRollChunks.length > 0) {
              for (const queued of this.preRollChunks.splice(0)) {
                this.ws.send(JSON.stringify({ audio: queued }));
              }
            }
            this.ws.send(JSON.stringify({ audio: base64 }));
          };

          // Microphone pipeline initialized; transition to listening once Gemini setup also completes
          this.micReady = true;
          this.maybeEnterListeningState();

        } catch (audioError: any) {
          console.error("Audio Context or Microphone Initialization Failed:", audioError);
          this.onError(`Permission error: ${audioError.message || "Microphone required for holographic Live link."}`);
          this.disconnect();
        }
      };

      this.ws.onmessage = async (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'voice_diagnostic') { if (data.message) this.onError(data.message); return; }
          
          // Root Error Handler message
          if (data.type === "error") {
            this.onError(data.error);
            this.disconnect();
            if (data.code === "INVALID_API_KEY") {
              // Keep the current screen stable so the user can read the error.
              // The key gate will be shown naturally on the next app launch.
              console.warn("[Myraa] Gemini rejected the configured API key.");
            }
            return;
          }

          // Handle server-side states
          if (data.type === "status") {
            console.log("[Myraa WS Status]:", data.status);
            if (data.status === "connecting_gemini") {
              // Wait for Gemini Live connection
            } else if (data.status === "connected") {
              this.liveReady = true;
              this.maybeEnterListeningState();
            } else if (data.status === "session_closed") {
              this.disconnect();
            }
            return;
          }

          // Handle audio payload (24kHz PCM model response)
          if (data.type === "audio" && data.audio) {
            if (performance.now() >= this.interruptedIgnoreUntil) {
              this.playAudioPCMChunk(data.audio);
            }
          }

          // Handle interruption signal (e.g. user talked over Myraa)
          if (data.type === "interrupted") {
            this.handleInterruption();
          }

          // Turn complete
          if (data.type === "turnComplete") {
            this.interruptedIgnoreUntil = 0;
            this.onTurnComplete?.();
            // Once Myraa completes speaking, change visual state back to listening
            setTimeout(() => {
              if (this.activeSources.length === 0 && this.currentState === "speaking") {
                this.setState("listening");
              }
            }, 80);
          }

          // Handle live captions transcription
          if (data.type === "transcription") {
            this.onTranscription(data.role, data.text);
          }

          // Handle memory synchronization
          if (data.type === "memory_sync" && data.memories) {
            if (this.onMemorySync) {
              this.onMemorySync(data.memories);
            }
          }

          // Handle Tool Calling
          if (data.type === "toolCall") {
            const { callId, name, args } = data;
            this.onToolCall(name, args, (result) => {
              // Send back execution result to server bridge
              if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({
                  type: "toolResponse",
                  id: callId,
                  name: name,
                  output: result
                }));
              }
            });
          }

          // Screen-vision lifecycle events from the server.
          if (data.type === "screenVisionState") {
            if (this.onScreenVisionState) {
              this.onScreenVisionState(data.state, {
                activeWindow: data.activeWindow ?? null,
                error: data.error ?? null,
              });
            }
          }

          if (data.type === "open_url" && typeof data.url === "string") {
            this.onOpenUrl?.(data.url);
          }

        } catch (parseError) {
          console.error("Error reading server packet:", parseError);
        }
      };

      this.ws.onerror = (wsError) => {
        console.error("WebSocket transport error:", wsError);
        this.onError("Holographic network link lost. Please check connection.");
        this.disconnect();
      };

      this.ws.onclose = () => {
        console.log("WebSocket connection closed");
        this.disconnect();
      };

    } catch (e: any) {
      console.error("Connection establish sequence failed:", e);
      this.onError(e.message || "Failed to initialize active channel.");
      this.disconnect();
    }
  }

  // Interruption triggers: stops all active audio players immediately
  private handleInterruption() {
    console.log("[Audio] Interruption signal received; flushing play logs.");
    this.interruptedIgnoreUntil = performance.now() + 320;
    
    // Stop all playing nodes
    this.activeSources.forEach((source) => {
      try {
        source.stop();
      } catch (err) {
        // Already finished or stopped
      }
    });
    this.activeSources = [];
    this.nextStartTime = 0;
    this.outputSpeechStartedAt = 0;
    
    // Set state back to user listening
    this.setState("listening");
  }

  /**
   * Lightweight local VAD for turn-taking. It never calls a model: it only
   * emits start/stop events and flushes buffered TTS immediately on barge-in.
   */
  private updateVoiceActivity(samples: Float32Array): boolean {
    let energy = 0;
    for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
    const rms = Math.sqrt(energy / Math.max(1, samples.length));
    const timestamp = performance.now();
    const myraaOutputActive = this.currentState === "speaking" || this.activeSources.length > 0;

    // Full-duplex speaker playback can leak back into the microphone even with
    // browser echo cancellation enabled. Do not feed that echo to Gemini. A
    // short guard protects the opening words; after it, a louder sustained
    // signal is still accepted as a genuine human barge-in.
    if (
      myraaOutputActive
      && this.outputSpeechStartedAt > 0
      && timestamp - this.outputSpeechStartedAt < this.bargeInGuardMs
    ) {
      this.voiceFrames = 0;
      return false;
    }

    const outputRms = myraaOutputActive ? this.readOutputRms() : 0;
    if (!myraaOutputActive && !this.userSpeaking && rms < 0.04) {
      this.ambientNoiseFloor = this.ambientNoiseFloor * 0.96 + rms * 0.04;
    }
    const nearField = evaluateNearFieldVoice(rms, this.ambientNoiseFloor);
    const threshold = myraaOutputActive
      ? Math.max(
          this.bargeInVoiceThreshold,
          Math.min(0.11, outputRms * 0.36 + 0.016),
        )
      : nearField.threshold;
    const requiredFrames = myraaOutputActive ? this.bargeInStartFrames : this.voiceStartFrames;

    if (rms >= threshold && (myraaOutputActive || nearField.accepted)) {
      if (this.onlyMyVoiceProfile && !this.userSpeaking) {
        let freqBins: Uint8Array | null = null;
        if (this.inputAnalyser) {
          freqBins = new Uint8Array(this.inputAnalyser.frequencyBinCount);
          this.inputAnalyser.getByteFrequencyData(freqBins);
        }
        const sample = extractSpeakerSample(samples, freqBins, 16000);
        if (sample) {
          const verdict = verifySpeakerMatch(sample, this.onlyMyVoiceProfile);
          if (!verdict.matched) {
            this.voiceFrames = 0;
            this.onSpeakerRejected?.(verdict.reason);
            return false;
          }
        }
      }

      this.lastVoiceAt = timestamp;
      this.voiceFrames += 1;
      if (!this.userSpeaking && this.voiceFrames >= requiredFrames) {
        const interruptedMyraa = myraaOutputActive;
        this.userSpeaking = true;
        if (interruptedMyraa) {
          this.emitConversationEvent("user_interrupted_myraa", rms);
          this.handleInterruption();
        }
        this.emitConversationEvent("user_started_speaking", rms);
      }
      return this.userSpeaking;
    }

    this.voiceFrames = 0;
    if (this.userSpeaking && timestamp - this.lastVoiceAt >= this.voiceStopDelayMs) {
      this.userSpeaking = false;
      this.emitConversationEvent("user_stopped_speaking", rms);
    }
    return this.userSpeaking;
  }

  private readOutputRms(): number {
    if (!this.outputAnalyser) return 0;
    const samples = new Uint8Array(this.outputAnalyser.fftSize);
    this.outputAnalyser.getByteTimeDomainData(samples);
    let energy = 0;
    for (let i = 0; i < samples.length; i++) {
      const normalized = (samples[i] - 128) / 128;
      energy += normalized * normalized;
    }
    return Math.sqrt(energy / Math.max(1, samples.length));
  }

  private emitConversationEvent(event: string, rms?: number) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: "conversationEvent", event, rms }));
  }

  // Direct raw PCM chunk scheduled playback at 24kHz
  private playAudioPCMChunk(base64Audio: string) {
    if (!this.outputAudioCtx || !this.outputGainNode) return;

    try {
      if (this.currentState !== "speaking" || this.activeSources.length === 0) {
        this.outputSpeechStartedAt = performance.now();
      }
      this.setState("speaking");
      const uint8Array = base64ToUint8Array(base64Audio);
      const raw = pcm16ToFloats(uint8Array);
      const floats = this.pitchShifter ? this.pitchShifter.process(raw) : raw;

      // Create AudioBuffer of 24000Hz (the exact playback sample rate of Gemini outputs)
      const buffer = this.outputAudioCtx.createBuffer(1, floats.length, 24000);
      buffer.getChannelData(0).set(floats);

      // Create Buffer source
      const source = this.outputAudioCtx.createBufferSource();
      source.buffer = buffer;

      // Connect source to gain which is routed to analyser & speakers
      source.connect(this.outputGainNode);

      const currentTime = this.outputAudioCtx.currentTime;
      
      // Gapless scheduler sync without inserting 30ms stutter on micro-jitter
      if (this.nextStartTime === 0 || currentTime - this.nextStartTime > 0.06) {
        this.nextStartTime = currentTime + 0.02;
      } else if (this.nextStartTime < currentTime) {
        this.nextStartTime = currentTime + 0.008;
      }

      source.start(this.nextStartTime);
      this.nextStartTime += buffer.duration;

      // Keep reference to handle real-time interruptions
      source.onended = () => {
        const index = this.activeSources.indexOf(source);
        if (index > -1) {
          this.activeSources.splice(index, 1);
        }
        
        // If there are no more active play nodes, revert state back to listening
        if (this.activeSources.length === 0 && this.currentState === "speaking") {
          this.outputSpeechStartedAt = 0;
          this.setState("listening");
        }
      };

      this.activeSources.push(source);

    } catch (playbackError) {
      console.error("PCM Chunk buffering/playback failed:", playbackError);
    }
  }

  // Fully cleanup and release microphones & connection sockets
  public disconnect() {
    this.isActivated = false;
    this.liveReady = false;
    this.outputReady = false;
    this.micReady = false;
    this.setState("disconnected");

    // Close WS socket
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }

    // Stop and release user microphone streams
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (e) {}
      });
      this.micStream = null;
    }

    // Disconnect routing nodes
    if (this.micProcessorNode) {
      try {
        this.micProcessorNode.disconnect();
      } catch (e) {}
      this.micProcessorNode = null;
    }

    if (this.micHighPassNode) {
      try {
        this.micHighPassNode.disconnect();
      } catch (e) {}
      this.micHighPassNode = null;
    }

    if (this.micSourceNode) {
      try {
        this.micSourceNode.disconnect();
      } catch (e) {}
      this.micSourceNode = null;
    }

    // Close Audio contexts
    if (this.inputAudioCtx) {
      try {
        this.inputAudioCtx.close();
      } catch (e) {}
      this.inputAudioCtx = null;
    }

    if (this.outputAudioCtx) {
      try {
        this.outputAudioCtx.close();
      } catch (e) {}
      this.outputAudioCtx = null;
    }

    this.activeSources = [];
    this.nextStartTime = 0;
    this.userSpeaking = false;
    this.voiceFrames = 0;
    this.lastVoiceAt = 0;
    this.outputSpeechStartedAt = 0;
    this.interruptedIgnoreUntil = 0;
    this.pendingTextMessages = [];
    this.preRollChunks = [];
    this.inputAnalyser = null;
    this.outputAnalyser = null;
    this.outputGainNode = null;
  }
}
