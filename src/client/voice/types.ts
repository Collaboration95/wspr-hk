// Shared client-side types for the Sollu voice pipeline.
// Note: src/shared/types.ts is owned by the foundation agent; voice-specific types live here
// and are re-exported from src/client/voice/index.ts.

export type SttLang = 'auto' | 'ta' | 'tam' | 'en' | 'eng' | 'hi' | 'hin' | 'kn' | 'kan';

export interface WordTiming {
  text: string;
  /** Word start offset in seconds. */
  start: number;
  /** Word end offset in seconds. */
  end: number;
}

export type SttProviderName = 'elevenlabs';

export interface SttResult {
  text: string;
  words: WordTiming[];
  language: string;
  provider: SttProviderName;
}

export interface ServerSttResponse {
  text: string;
  words: WordTiming[];
  language: string;
  provider: 'elevenlabs';
}

export interface ServerSttError {
  status?: number;
  message: string;
  budgetReached?: boolean;
  rateLimited?: boolean;
  keyNotSet?: boolean;
  retryAfterSec?: number;
}

export type SttRequestOutcome =
  | { ok: true; data: ServerSttResponse }
  | { ok: false; error: ServerSttError };

export interface VoiceServerConfig {
  stt: 'elevenlabs' | null;
  llm: 'openai' | null;
  ready: boolean;
  missing: string[];
  sttBudget?: {
    used: number;
    limit: number;
    cap: number;
    remaining: number;
    reached: boolean;
  } | null;
}

export interface RecordingResult extends SttResult {
  /** 16 kHz mono 16-bit PCM WAV recording. */
  wavBlob: Blob;
  /** Alias of wavBlob for audio playback and clip cutting. */
  audioBlob: Blob;
  /** Object URL for audioBlob (caller may pass directly to <audio> or cutClip). */
  audioUrl: string;
  /** Duration of the recorded WAV in seconds. */
  durationSec: number;
  /** Present when /api/stt failed (text is then empty). */
  serverError?: ServerSttError;
}

export interface RecorderOptions {
  /** Any MediaStream (real mic or virtual MediaStreamDestination.stream). Omit to open the real mic. */
  stream?: MediaStream;
  /** Language hint for /api/stt. Default 'tam'. */
  lang?: SttLang;
  /** Live audio level 0..1 (~20 fps) for waveforms. */
  onLevel?: (level: number) => void;
  /** Send 16 kHz WAV to POST /api/stt on stop(). Default true. */
  transcribeOnStop?: boolean;
  /** Hard safety cap in ms. Default 120_000 (2 min). */
  maxMs?: number;
  /** Optional AbortSignal to cancel recording. */
  signal?: AbortSignal;
}

export type RecorderState = 'idle' | 'recording' | 'processing' | 'stopped';

export interface VoiceRecorder {
  start(): Promise<void>;
  stop(): Promise<RecordingResult>;
  abort(): void;
  readonly state: RecorderState;
  readonly level: number;
}

export type DemoClipId =
  | 'doctor-wrapup-ta'
  | 'patient-question-ta'
  | 'patient-reply-ta'
  | 'doctor-wrapup-kn'
  | 'doctor-wrapup-hi'
  | (string & {});

export interface SimulateSpeechOptions {
  /** Language hint for /api/stt. Inferred from clipId suffix (-ta/-hi/-kn) when omitted. */
  lang?: SttLang;
  /** Live audio level 0..1 from the playing clip routed through Web Audio. */
  onLevel?: (level: number) => void;
  /** Scribe's words for the clip, once /api/stt returns. */
  onInterim?: (text: string, words?: WordTiming[]) => void;
  /** Playback finished; the recording is on its way to /api/stt. */
  onTranscribing?: () => void;
  /** Called once playback & transcription complete. */
  onFinal?: (result: SimulationResult) => void;
  /** Play audio through speakers in addition to feeding the virtual mic. Default true. */
  audible?: boolean;
  /** Playback rate multiplier (e.g. 1.0). Default 1. */
  playbackRate?: number;
  /** Optional AbortSignal to stop playback early. */
  signal?: AbortSignal;
}

export interface SimulationResult extends RecordingResult {
  clipId: string;
  sourceAudioUrl: string;
}

export interface SimulationHandle extends Promise<SimulationResult> {
  /** Stop playback early and transcribe what played so far. */
  stop(): void;
  /** Abort playback immediately without calling onFinal. */
  abort(): void;
}

export interface CutClipOptions {
  /** Extra padding in ms on both ends of the slice. Default 0. */
  padMs?: number;
}
