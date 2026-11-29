/**
 * Microphone recorder with a live level meter and automatic stop when the
 * speaker pauses, so a shopkeeper can just talk and wait.
 */
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
const SPEECH_LEVEL = 0.035; // RMS above this counts as speech
const SILENCE_MS = 1600; // stop after this much quiet once speech was heard
const MAX_MS = 20_000;

export function voiceSupported() {
  return Boolean(globalThis.navigator?.mediaDevices?.getUserMedia && globalThis.MediaRecorder);
}

export class Recorder {
  constructor({ onLevel = () => {}, onAutoStop = () => {} } = {}) {
    this.onLevel = onLevel;
    this.onAutoStop = onAutoStop;
    this.chunks = [];
    this.active = false;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? '';
    this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : {});
    this.chunks = [];
    this.recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size) this.chunks.push(event.data);
    });
    this.recorder.start(400); // small chunks so live captions can be sent while speaking
    this.active = true;
    this.startedAt = performance.now();
    this.watchLevels();
  }

  watchLevels() {
    const AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioContextClass) return;
    this.audioContext = new AudioContextClass();
    const analyser = this.audioContext.createAnalyser();
    analyser.fftSize = 1024;
    this.audioContext.createMediaStreamSource(this.stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let heardSpeech = false;
    let lastLoud = performance.now();

    const tick = () => {
      if (!this.active) return;
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      this.onLevel(Math.min(1, rms * 8));
      const now = performance.now();
      if (rms > SPEECH_LEVEL) {
        heardSpeech = true;
        lastLoud = now;
      }
      if ((heardSpeech && now - lastLoud > SILENCE_MS) || now - this.startedAt > MAX_MS) {
        this.onAutoStop();
        return;
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  get mimeType() {
    return this.recorder?.mimeType || 'audio/webm';
  }

  get elapsedMs() {
    return this.active ? performance.now() - this.startedAt : 0;
  }

  /** Everything recorded so far, as a playable file (used for live captions). */
  snapshot() {
    return new Blob(this.chunks, { type: this.mimeType });
  }

  stop() {
    if (!this.recorder || this.recorder.state === 'inactive') return Promise.resolve(this.snapshot());
    return new Promise((resolve) => {
      this.recorder.addEventListener('stop', () => resolve(this.snapshot()), { once: true });
      this.recorder.stop();
      this.release();
    });
  }

  cancel() {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.release();
  }

  release() {
    this.active = false;
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.audioContext?.close().catch(() => {});
  }
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not read the recording.'));
    reader.readAsDataURL(blob);
  });
}
