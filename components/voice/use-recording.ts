"use client";

import { useEffect, useRef, useState } from "react";

type Capture = {recorder: MediaRecorder; stream: MediaStream; timer?: ReturnType<typeof setTimeout>};
const stopTracks = (stream: MediaStream) => stream.getTracks().forEach(track => track.stop());
const supported = ["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"];

export function useRecording(onTranscript: (text: string) => void) {
  const [status, setStatus] = useState<"idle" | "opening" | "recording" | "transcribing">("idle");
  const [error, setError] = useState("");
  const capture = useRef<Capture | null>(null);
  const pending = useRef<AbortController | null>(null);
  const attempt = useRef(0);

  useEffect(() => () => {
    attempt.current++;
    pending.current?.abort();
    if (capture.current) {
      clearTimeout(capture.current.timer);
      stopTracks(capture.current.stream);
      capture.current = null;
    }
  }, []);

  function cancel() {
    attempt.current++;
    pending.current?.abort();
    pending.current = null;
    if (capture.current) {
      const {recorder, stream, timer} = capture.current;
      capture.current = null;
      clearTimeout(timer);
      if (recorder.state !== "inactive") recorder.stop();
      stopTracks(stream);
    }
    setStatus("idle");
  }

  async function start() {
    if (status !== "idle") return;
    setError("");
    const id = ++attempt.current;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot record audio. Try live speech or type your command.");
      return;
    }
    const mimeType = supported.find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {setError("This browser does not have a supported recording format."); return;}
    setStatus("opening");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: true});
      if (attempt.current !== id) {stopTracks(stream); return;}
      const recorder = new MediaRecorder(stream, {mimeType, audioBitsPerSecond: 48_000});
      const parts: Blob[] = [];
      const clip = {recorder, stream, timer: undefined as Capture["timer"]};
      capture.current = clip;
      recorder.ondataavailable = event => {if (event.data.size) parts.push(event.data);};
      recorder.onerror = () => {
        if (attempt.current !== id) return;
        cancel();
        setError("The microphone recording stopped. Try again.");
      };
      recorder.onstop = async () => {
        clearTimeout(clip.timer);
        stopTracks(clip.stream);
        if (attempt.current !== id) return;
        capture.current = null;
        const audio = new Blob(parts, {type: recorder.mimeType || mimeType});
        if (!audio.size) {setStatus("idle"); setError("No audio was recorded. Try again."); return;}
        const request = new AbortController();
        pending.current = request;
        setStatus("transcribing");
        try {
          const result = await fetch("/api/voice", {method: "POST", body: audio, signal: request.signal});
          const data = await result.json();
          if (!result.ok) throw new Error(typeof data.message === "string" ? data.message : "Transcription failed.");
          if (typeof data.transcript !== "string" || !data.transcript.trim()) throw new Error("No clear words were transcribed.");
          if (attempt.current === id) onTranscript(data.transcript);
        } catch (error) {
          if (!request.signal.aborted && attempt.current === id) setError(error instanceof Error ? error.message : "Transcription failed.");
        } finally {
          if (attempt.current === id) {pending.current = null; setStatus("idle");}
        }
      };
      recorder.start();
      clip.timer = setTimeout(() => {if (recorder.state === "recording") recorder.stop();}, 15_000);
      setStatus("recording");
    } catch (error) {
      if (stream) stopTracks(stream);
      if (attempt.current !== id) return;
      capture.current = null;
      setStatus("idle");
      setError(error instanceof Error && error.name === "NotAllowedError"
        ? "Allow microphone access in the browser, or type your command."
        : "The microphone could not start. Check your input device and try again.");
    }
  }

  function finish() {
    const recorder = capture.current?.recorder;
    if (recorder?.state === "recording") recorder.stop();
  }
  return {status, error, start, cancel, finish};
}

