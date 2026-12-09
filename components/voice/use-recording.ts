"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type RecordingMeta = {language?: string};
export type RecordingStatus = "idle" | "opening" | "recording" | "transcribing";

type Capture = {
  recorder: MediaRecorder;
  stream: MediaStream;
  timer?: ReturnType<typeof setTimeout>;
  raf?: number;
  audioCtx?: AudioContext;
  hasSpeech: boolean;
  discarded?: boolean;
};

const stopTracks = (stream: MediaStream) => stream.getTracks().forEach(track => track.stop());
const supported = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg", "audio/mp4", "audio/wav"];
const BAR_COUNT = 16;
const EMPTY_LEVELS = Array.from({length: BAR_COUNT}, () => 0);

export function useRecording(
  onTranscript: (text: string, meta?: RecordingMeta) => void,
  options?: {autoSubmitOnSilence?: boolean; silenceMs?: number; maxDurationMs?: number},
) {
  const [status, setStatus] = useState<RecordingStatus>("idle");
  const [error, setError] = useState("");
  const [levels, setLevels] = useState<number[]>(EMPTY_LEVELS);
  const [speechDetected, setSpeechDetected] = useState(false);
  const capture = useRef<Capture | null>(null);
  const pending = useRef<AbortController | null>(null);
  const attempt = useRef(0);
  const handler = useRef(onTranscript);
  const optionsRef = useRef(options);

  useEffect(() => { handler.current = onTranscript; }, [onTranscript]);
  useEffect(() => { optionsRef.current = options; }, [options]);

  const cleanupAudio = useCallback((item: Capture | null) => {
    if (!item) return;
    if (item.timer) clearTimeout(item.timer);
    if (item.raf) cancelAnimationFrame(item.raf);
    stopTracks(item.stream);
    void item.audioCtx?.close().catch(() => undefined);
    setLevels(EMPTY_LEVELS);
    setSpeechDetected(false);
  }, []);

  useEffect(() => () => {
    attempt.current++;
    pending.current?.abort();
    cleanupAudio(capture.current);
    capture.current = null;
  }, [cleanupAudio]);

  const cancel = useCallback(() => {
    attempt.current++;
    pending.current?.abort();
    pending.current = null;
    if (capture.current) {
      const current = capture.current;
      current.discarded = true;
      capture.current = null;
      if (current.recorder.state !== "inactive") {
        try { current.recorder.stop(); } catch {}
      }
      cleanupAudio(current);
    }
    setStatus("idle");
  }, [cleanupAudio]);

  const finish = useCallback(() => {
    const recorder = capture.current?.recorder;
    if (recorder?.state === "recording") recorder.stop();
  }, []);

  const start = useCallback(async (override?: {autoSubmitOnSilence?: boolean}) => {
    if (capture.current || pending.current) return;
    setError("");
    const id = ++attempt.current;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot record audio. Try typing your command.");
      return;
    }
    const mimeType = supported.find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("This browser does not have a supported recording format.");
      return;
    }
    const autoVad = override?.autoSubmitOnSilence ?? optionsRef.current?.autoSubmitOnSilence ?? false;
    const silenceMs = optionsRef.current?.silenceMs ?? 1400;
    const maxDurationMs = optionsRef.current?.maxDurationMs ?? 22_000;

    setStatus("opening");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true},
      });
      if (attempt.current !== id) {
        stopTracks(stream);
        return;
      }
      const recorder = new MediaRecorder(stream, {mimeType, audioBitsPerSecond: 32_000});
      const parts: Blob[] = [];
      const clip: Capture = {recorder, stream, hasSpeech: !autoVad};
      capture.current = clip;

      // Attach Web Audio AnalyserNode for real waveform bars + silence detection (VAD).
      // Safely skipped when stream is a test mock without audio tracks.
      const AudioCtx = window.AudioContext ?? (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
      if (AudioCtx && typeof AudioCtx === "function") {
        try {
          const audioCtx = new AudioCtx();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          clip.audioCtx = audioCtx;
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const timeDomain = new Uint8Array(analyser.fftSize);
          let speechStartedAt = 0;
          let lastVoiceAt = performance.now();
          let lastFrameUi = 0;

          const tick = () => {
            if (capture.current !== clip || recorder.state !== "recording") return;
            analyser.getByteFrequencyData(bins);
            analyser.getByteTimeDomainData(timeDomain);
            let sumSquares = 0;
            for (let i = 0; i < timeDomain.length; i++) {
              const centered = (timeDomain[i] - 128) / 128;
              sumSquares += centered * centered;
            }
            const rms = Math.sqrt(sumSquares / timeDomain.length);
            const now = performance.now();
            const active = rms > 0.022;
            if (active) {
              if (!speechStartedAt) speechStartedAt = now;
              lastVoiceAt = now;
              if (now - speechStartedAt >= 220) clip.hasSpeech = true;
            }
            if (now - lastFrameUi >= 55) {
              lastFrameUi = now;
              setSpeechDetected(active);
              const nextLevels = Array.from({length: BAR_COUNT}, (_, idx) => {
                const startIdx = Math.floor((idx * bins.length) / (BAR_COUNT * 2));
                const endIdx = Math.max(startIdx + 1, Math.floor(((idx + 1) * bins.length) / (BAR_COUNT * 2)));
                let peak = 0;
                for (let j = startIdx; j < endIdx; j++) peak = Math.max(peak, bins[j]);
                return Number(Math.min(1, peak / 210).toFixed(3));
              });
              setLevels(nextLevels);
            }
            if (autoVad && clip.hasSpeech && now - lastVoiceAt >= silenceMs && now - speechStartedAt >= 450) {
              recorder.stop();
              return;
            }
            clip.raf = requestAnimationFrame(tick);
          };
          clip.raf = requestAnimationFrame(tick);
        } catch {
          // Non-audio mock streams (e.g. Playwright tests) skip AnalyserNode gracefully.
          clip.hasSpeech = true;
        }
      } else {
        clip.hasSpeech = true;
      }

      recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
      recorder.onerror = () => {
        if (attempt.current !== id) return;
        cancel();
        setError("The microphone recording stopped. Try again.");
      };
      recorder.onstop = async () => {
        cleanupAudio(clip);
        if (attempt.current !== id || clip.discarded) return;
        capture.current = null;
        const rawType = (recorder.mimeType || mimeType).split(";")[0].trim();
        const audio = new Blob(parts, {type: rawType});
        if (!audio.size || (autoVad && !clip.hasSpeech)) {
          setStatus("idle");
          setError(autoVad ? "No speech detected. Speak clearly or tap the mic again." : "No audio was recorded. Try again.");
          return;
        }
        const request = new AbortController();
        pending.current = request;
        setStatus("transcribing");
        try {
          const result = await fetch("/api/voice", {method: "POST", body: audio, signal: request.signal});
          const data = await result.json().catch(() => ({}));
          if (!result.ok) throw new Error(typeof data.message === "string" ? data.message : "Transcription failed.");
          if (typeof data.transcript !== "string" || !data.transcript.trim()) {
            throw new Error("No clear words were transcribed.");
          }
          if (attempt.current === id) {
            handler.current(data.transcript, {
              language: typeof data.language === "string" ? data.language : undefined,
            });
          }
        } catch (err) {
          if (!request.signal.aborted && attempt.current === id) {
            setError(err instanceof Error ? err.message : "Transcription failed.");
          }
        } finally {
          if (attempt.current === id) {
            pending.current = null;
            setStatus("idle");
          }
        }
      };

      recorder.start(250);
      clip.timer = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, maxDurationMs);
      setStatus("recording");
    } catch (err) {
      if (stream) stopTracks(stream);
      if (attempt.current !== id) return;
      capture.current = null;
      setStatus("idle");
      setError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Allow microphone access in the browser, or type your command."
          : err instanceof Error && err.name === "NotFoundError"
            ? "No microphone device was found. Type your command instead."
            : "The microphone could not start. Check your input device and try again.",
      );
    }
  }, [cancel, cleanupAudio]);

  return {status, error, levels, speechDetected, start, cancel, finish};
}
