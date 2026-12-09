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
    const silenceMs = optionsRef.current?.silenceMs ?? 1100;
    const maxDurationMs = optionsRef.current?.maxDurationMs ?? 20_000;

    // Create & unlock AudioContext synchronously within the user click gesture before awaiting getUserMedia.
    const AudioCtx = window.AudioContext ?? (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    let preAudioCtx: AudioContext | undefined;
    if (AudioCtx && typeof AudioCtx === "function") {
      try {
        preAudioCtx = new AudioCtx();
        if (preAudioCtx.state === "suspended") void preAudioCtx.resume().catch(() => undefined);
      } catch {
        preAudioCtx = undefined;
      }
    }

    setStatus("opening");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true},
      });
      if (attempt.current !== id) {
        stopTracks(stream);
        void preAudioCtx?.close().catch(() => undefined);
        return;
      }
      const recorder = new MediaRecorder(stream, {mimeType, audioBitsPerSecond: 32_000});
      const parts: Blob[] = [];
      const clip: Capture = {recorder, stream, audioCtx: preAudioCtx, hasSpeech: !autoVad};
      capture.current = clip;

      if (preAudioCtx) {
        try {
          if (preAudioCtx.state === "suspended") await preAudioCtx.resume().catch(() => undefined);
          const source = preAudioCtx.createMediaStreamSource(stream);
          const analyser = preAudioCtx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.6;
          source.connect(analyser);
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const timeDomain = new Uint8Array(analyser.fftSize);
          const openedAt = performance.now();
          let noiseFloor = 0.004;
          let speechStartedAt = 0;
          let lastVoiceAt = openedAt;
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

            // Calibrate ambient noise floor smoothly during initial 300ms or quiet periods.
            if (!speechStartedAt && now - openedAt < 300) {
              noiseFloor = noiseFloor * 0.8 + rms * 0.2;
            }
            const threshold = Math.min(0.025, Math.max(0.007, noiseFloor * 2.2));
            const active = rms > threshold;

            if (active) {
              if (!speechStartedAt) speechStartedAt = now;
              lastVoiceAt = now;
              if (now - speechStartedAt >= 180) clip.hasSpeech = true;
            }
            if (now - lastFrameUi >= 55) {
              lastFrameUi = now;
              setSpeechDetected(active);
              const nextLevels = Array.from({length: BAR_COUNT}, (_, idx) => {
                const startIdx = Math.floor((idx * bins.length) / (BAR_COUNT * 2));
                const endIdx = Math.max(startIdx + 1, Math.floor(((idx + 1) * bins.length) / (BAR_COUNT * 2)));
                let peak = 0;
                for (let j = startIdx; j < endIdx; j++) peak = Math.max(peak, bins[j]);
                return Number(Math.min(1, peak / 190).toFixed(3));
              });
              setLevels(nextLevels);
            }
            // Automatically turn off recording once the user pauses after speaking (Gemini Live feel).
            if (autoVad && clip.hasSpeech && now - lastVoiceAt >= silenceMs && now - speechStartedAt >= 400) {
              recorder.stop();
              return;
            }
            // Automatically stop if the mic was left open in silence for > 6.5 seconds.
            if (autoVad && !clip.hasSpeech && now - openedAt >= 6500) {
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
        if (!audio.size || (autoVad && !clip.hasSpeech && audio.size < 16_000)) {
          setStatus("idle");
          setError(autoVad ? "No speech detected. Tap the mic and speak clearly, or type below." : "No audio was recorded. Try again.");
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
            const msg = err instanceof Error ? err.message : "Transcription failed.";
            setError(/failed to fetch/i.test(msg) ? "Could not reach the EventPilot voice server. Refresh the page and try again." : msg);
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
      void preAudioCtx?.close().catch(() => undefined);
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
