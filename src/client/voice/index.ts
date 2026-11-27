/**
 * Sollu Voice Pipeline — Public Client API
 * ========================================
 * No text-to-speech exists anywhere in Sollu. Patients hear only the doctor's recorded voice
 * or per-medicine clips sliced using word-level timestamps.
 *
 * Quick guide for UI components:
 *
 * 1. Record from the real microphone (or ANY MediaStream):
 *    ```ts
 *    import { createRecorder, onLevel } from '../voice';
 *
 *    const off = onLevel((lvl) => setBars(lvl)); // 0..1 live amplitude for waveforms
 *    const rec = createRecorder({
 *      lang: 'ta', // 'auto' | 'ta' | 'en' | 'kn'
 *      onInterim: (text) => setLiveText(text),
 *    });
 *    await rec.start();
 *    // ... user taps ✓ (end) ...
 *    const res = await rec.stop();
 *    // res: { text, words: [{ text, start, end }], language, provider, wavBlob, audioBlob, audioUrl, durationSec }
 *    off();
 *    ```
 *
 * 2. Demo speaker box ("Play the doctor" / "Play the patient") via virtual mic:
 *    ```ts
 *    import { simulateSpeech } from '../voice';
 *
 *    const sim = simulateSpeech('doctor-wrapup-ta', {
 *      audible: true, // set false in automated tests
 *      onLevel: (lvl) => setBars(lvl),
 *      onInterim: (text, words) => setLiveText(text),
 *      onFinal: (res) => handleTranscript(res),
 *    });
 *    // Optional early stop: sim.stop() or sim.abort()
 *    const finalRes = await sim;
 *    ```
 *    Available clip IDs: 'doctor-wrapup-ta' | 'patient-question-ta' | 'patient-reply-ta' | 'doctor-wrapup-kn'
 *    - Plays `/demo/audio/<clipId>.(m4a|wav|mp3)` through Web Audio into the exact same capture + /api/stt path.
 *    - If live STT fails or is refused (501 key not set / 429 demo budget reached), seamlessly falls back to
 *      `/demo/transcripts/<clipId>.json` while streaming words out on their real timings during playback.
 *
 * 3. Cut per-medicine doctor voice clips from word timestamps:
 *    ```ts
 *    import { cutClip, cutWordSpan } from '../voice';
 *
 *    const clipUrl = await cutClip(res.audioUrl, 1.2, 3.8);
 *    // Or directly from brain `sourceSpan` word indices:
 *    const medClipUrl = await cutWordSpan(res.audioUrl, res.words, spanStartIdx, spanEndIdx);
 *    ```
 *
 * 4. Direct server STT & config calls:
 *    ```ts
 *    import { sttRequest, fetchConfig } from '../voice';
 *    const out = await sttRequest(wav16kBlob, 'auto');
 *    ```
 */

// Recorder (real mic or any virtual MediaStream → 16 kHz mono WAV + /api/stt)
export { createRecorder, recordFromMic, recordFromStream } from './recorder';

// Virtual mic simulator (demo speaker box)
export { DEMO_CLIPS, isSimulating, simulateSpeech, stopSimulation } from './simulator';

// Clip cutting (decodeAudioData + slice → WAV object URL)
export { cutClip, cutWordSpan } from './clips';

// Server STT + config + remote brain helpers
export { classifyRemote, fetchConfig, parseRemote, sttRequest, transcribeRemote } from './api';

// Global live level (0..1) and listening-state subscriptions
export {
  attachLevelMeter,
  getCurrentLevel,
  onLevel,
  onListeningChange,
  onMicLevel,
} from './levels';

// WAV encoding / 16 kHz resampling helpers
export {
  TARGET_SAMPLE_RATE,
  audioBufferToWav16k,
  encodeWav,
  mixToMono,
  toWav16k,
  wav16kDurationSec,
} from './wav';

// Legacy-compatible single-turn listener
export {
  DOCTOR_LANG,
  PATIENT_LANG,
  SttError,
  abortListening,
  canListen,
  isListening,
  listen,
  recordUntilStop,
  stopListening,
  sttSupported,
} from './stt';
export type { ListenOptions, ListenResult, RecognitionLang, SttErrorCode } from './stt';

// Types
export type {
  CutClipOptions,
  DemoClipId,
  RecorderOptions,
  RecorderState,
  RecordingResult,
  ServerSttError,
  ServerSttResponse,
  SimulateSpeechOptions,
  SimulationHandle,
  SimulationResult,
  SttLang,
  SttProviderName,
  SttRequestOutcome,
  SttResult,
  VoiceRecorder,
  VoiceServerConfig,
  WordTiming,
} from './types';
