"use client";

import { useEffect, useRef, useState } from "react";

interface RecognitionResultEvent {
  results: ArrayLike<{isFinal: boolean; 0: {transcript: string}}>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onerror: ((event: {error: string}) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function useSpeech(onText: (text: string) => void, onFallback?: () => void) {
  const [phase, setPhase] = useState<"idle" | "listening" | "speaking">("idle");
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState("");
  const [interim, setInterim] = useState("");
  const [detectingSpeech, setDetectingSpeech] = useState(false);
  const session = useRef(false);
  const userSpeaking = useRef(false);
  const recognition = useRef<Recognition | null>(null);
  const spoken = useRef<SpeechSynthesisUtterance | null>(null);
  const handler = useRef(onText);
  const fallbackHandler = useRef(onFallback);

  useEffect(() => {handler.current = onText;}, [onText]);
  useEffect(() => {fallbackHandler.current = onFallback;}, [onFallback]);
  useEffect(() => () => {
    session.current = false;
    userSpeaking.current = false;
    recognition.current?.abort();
    if (spoken.current) window.speechSynthesis?.cancel();
  }, []);

  function stop() {
    session.current = false;
    userSpeaking.current = false;
    setEnabled(false);
    const listener = recognition.current;
    recognition.current = null;
    listener?.abort();
    spoken.current = null;
    window.speechSynthesis?.cancel();
    setPhase("idle");
    setInterim("");
    setDetectingSpeech(false);
  }
  function listen() {
    if (recognition.current || !session.current) return;
    const browser = window as SpeechWindow;
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      stop();
      if (fallbackHandler.current) {
        fallbackHandler.current();
        return;
      }
      setError("Voice recognition is unavailable here. Open EventPilot in Chrome or type your command.");
      return;
    }
    const listener = new SpeechRecognition();
    listener.lang = navigator.language || "en-IN";
    listener.continuous = false;
    listener.interimResults = true;
    listener.onspeechstart = () => {
      if (recognition.current !== listener) return;
      userSpeaking.current = true;
      setDetectingSpeech(true);
    };
    listener.onspeechend = () => {if (recognition.current === listener) setDetectingSpeech(false);};
    listener.onresult = event => {
      if (recognition.current !== listener) return;
      const result = event.results[event.results.length - 1];
      if (!result) return;
      const text = result[0].transcript.trim();
      if (!text) return;
      if (!result.isFinal) {userSpeaking.current = true; setInterim(text); return;}
      userSpeaking.current = false;
      recognition.current = null;
      setInterim("");
      setDetectingSpeech(false);
      setPhase("idle");
      listener.abort();
      handler.current(text);
    };
    listener.onerror = event => {
      if (recognition.current !== listener) return;
      stop();
      if ((event.error === "network" || event.error === "service-not-allowed" || event.error === "language-not-supported") && fallbackHandler.current) {
        fallbackHandler.current();
        return;
      }
      setError(event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Allow microphone access in your browser to speak, or type a command."
        : event.error === "no-speech" ? "I didn’t hear you. Tap the mic to try again."
        : "Live speech could not connect. Record a short message or type your command.");
    };
    listener.onend = () => {
      if (recognition.current !== listener) return;
      recognition.current = null;
      stop();
    };
    try {
      recognition.current = listener;
      listener.start();
      setPhase("listening");
    } catch {stop(); setError("The microphone could not start. Check browser permissions.");}
  }

  function speak(text: string, options?: {pitch: number; rate: number; onlyWhenQuiet?: boolean; preview?: boolean}) {
    if ((!session.current && !options?.preview) || (options?.onlyWhenQuiet && (spoken.current || userSpeaking.current))) return;
    if (!("speechSynthesis" in window)) {listen(); return;}
    const listener = recognition.current;
    recognition.current = null;
    listener?.abort();
    userSpeaking.current = false;
    setDetectingSpeech(false);
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = navigator.language || "en-IN";
    utterance.pitch = options?.pitch ?? 1;
    utterance.rate = options?.rate ?? 0.98;
    spoken.current = utterance;
    setPhase("speaking");
    const end = () => {
      if (spoken.current !== utterance) return;
      spoken.current = null;
      setPhase("idle");
      listen();
    };
    utterance.onend = end;
    utterance.onerror = end;
    window.speechSynthesis.speak(utterance);
  }
  function toggle() {
    if (session.current) {stop(); return;}
    if (spoken.current) {
      spoken.current = null;
      window.speechSynthesis?.cancel();
    }
    setError("");
    setEnabled(true);
    session.current = true;
    listen();
  }
  return {phase, enabled, error, interim, detectingSpeech, toggle, stop, speak};
}

