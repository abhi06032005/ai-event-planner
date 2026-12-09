"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { personas } from "@/components/agents/personas";
import { useAssistant, type AssistantUiState } from "./assistant-provider";

const stateLabels: Record<AssistantUiState, string> = {
  idle: "Ready · Alt+V",
  opening: "Opening microphone…",
  listening: "Listening (auto-sends on pause)",
  transcribing: "Transcribing with Whisper…",
  processing: "Understanding request…",
  executing: "Executing actions…",
  speaking: "Speaking reply…",
  "awaiting-confirmation": "Awaiting confirmation",
  error: "Action needed",
};

export function FloatingVoiceAssistant() {
  const {
    assistantState,
    assistantOpen,
    setAssistantOpen,
    conversation,
    recording,
    autoNavigate,
    setAutoNavigate,
    muted,
    setMuted,
    pendingConfirmation,
    proposal,
    undoStack,
    assistantError,
    activity,
    busy,
    sendAssistantText,
    toggleFloatingVoice,
    cancelActiveWork,
    undoLast,
    resolvePending,
  } = useAssistant();

  const [textInput, setTextInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [conversation, activity, assistantOpen]);

  function submitText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed) return;
    setTextInput("");
    void sendAssistantText(trimmed);
  }

  const isWorking =
    assistantState !== "idle" &&
    assistantState !== "error" &&
    assistantState !== "awaiting-confirmation";

  const recentAgentLogs = busy ? activity.slice(-4) : [];

  return (
    <aside
      className={`vf-dock no-print vf-state-${assistantState}`}
      aria-label="Floating voice assistant"
    >
      {assistantOpen && (
        <div className="vf-panel card" role="region" aria-label="Voice assistant conversation">
          <div className="vf-header">
            <div className="vf-title">
              <span className={`vf-orb vf-orb-sm vf-orb-${assistantState}`} aria-hidden="true">
                <AudioLines size={15}/>
              </span>
              <div>
                <strong>EventPilot Voice</strong>
                <small>{stateLabels[assistantState]}</small>
              </div>
            </div>
            <div className="vf-header-controls">
              <button
                type="button"
                className={`vf-pill-btn ${autoNavigate ? "active" : ""}`}
                aria-pressed={autoNavigate}
                aria-label="Auto-navigate"
                title="Automatically switch tabs and scroll to AI changes"
                onClick={() => setAutoNavigate(!autoNavigate)}
              >
                <Compass size={13}/> <span>Auto-nav</span>
              </button>
              <button
                type="button"
                className="vf-icon-btn"
                aria-pressed={muted}
                aria-label="Mute voice replies"
                title={muted ? "Unmute spoken replies" : "Mute spoken replies"}
                onClick={() => setMuted(!muted)}
              >
                {muted ? <VolumeX size={15}/> : <Volume2 size={15}/>}
              </button>
              {undoStack.length > 0 && (
                <button
                  type="button"
                  className="vf-icon-btn"
                  aria-label="Undo last change"
                  title={`Undo: ${undoStack[undoStack.length - 1].label}`}
                  onClick={() => void undoLast()}
                >
                  <RotateCcw size={15}/>
                </button>
              )}
              <button
                type="button"
                className="vf-icon-btn"
                aria-label="Minimize voice assistant"
                onClick={() => setAssistantOpen(false)}
              >
                <ChevronDown size={16}/>
              </button>
            </div>
          </div>

          <div className="vf-waveform-row" aria-hidden="true">
            <div className="vf-waveform">
              {recording.levels.map((level, idx) => (
                <span
                  key={idx}
                  style={{
                    transform: `scaleY(${recording.status === "recording" ? Math.max(0.14, Math.min(1, 0.14 + level * 0.95)) : 0.14})`,
                    opacity: recording.status === "recording" ? 0.5 + level * 0.5 : 0.35,
                  }}
                />
              ))}
            </div>
            {recording.status === "recording" && (
              <small className="vf-vad-note">
                {recording.speechDetected ? "Speech detected" : "Speak in English, Hindi, Hinglish…"}
              </small>
            )}
          </div>

          <div className="vf-thread" ref={scrollRef} aria-live="polite">
            {conversation.length === 0 && (
              <div className="vf-empty">
                <p>Speak or type in <strong>English, Hindi, Hinglish, Marathi, or Kannada</strong>.</p>
                <div className="vf-examples">
                  <button type="button" onClick={() => void sendAssistantText("Plan a birthday tomorrow for 100 guests with a budget of 50000 rupees")}>
                    “Plan a birthday tomorrow…”
                  </button>
                  <button type="button" onClick={() => void sendAssistantText("Food ka budget 5000 badhao aur decoration ka kam karo")}>
                    “Food ka budget 5000 badhao…”
                  </button>
                  <button type="button" onClick={() => void sendAssistantText("Show me the remaining tasks")}>
                    “Show remaining tasks”
                  </button>
                </div>
              </div>
            )}

            {conversation.map(entry => (
              <div key={entry.id} className={`vf-turn vf-turn-${entry.role}`}>
                <div className="vf-turn-head">
                  <strong>{entry.role === "user" ? "You" : "EventPilot"}</strong>
                  {entry.language && <span className="vf-lang-badge">{entry.language.toUpperCase()}</span>}
                </div>
                <p>{entry.text}</p>
                {entry.tools && entry.tools.length > 0 && (
                  <div className="vf-tools">
                    {entry.tools.map(tool => (
                      <div key={tool.id} className={`vf-tool-card vf-tool-${tool.status}`}>
                        <div className="vf-tool-head">
                          <code>{tool.toolName}</code>
                          <span className={`status ${tool.status === "completed" ? "completed" : tool.status === "failed" ? "rejected" : "revising"}`}>
                            {tool.status}
                          </span>
                        </div>
                        <small className="vf-tool-purpose">{tool.purpose}</small>
                        <ul className="vf-tool-steps">
                          {tool.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ul>
                        {(tool.before || tool.after) && (
                          <div className="vf-diff">
                            {tool.before && <span><strong>Before:</strong> {tool.before}</span>}
                            {tool.after && <span><strong>After:</strong> {tool.after}</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {recentAgentLogs.length > 0 && (
              <div className="vf-agent-stream">
                <strong>Live Multi-Agent Crew</strong>
                <ul>
                  {recentAgentLogs.map((item, idx) => (
                    <li key={idx}>
                      <span>{personas[item.agent].name}:</span> {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {(pendingConfirmation || proposal) && (
            <div className="vf-confirm-bar">
              <button type="button" className="button primary" onClick={() => void resolvePending("confirm")}>
                <Check size={14}/> Confirm
              </button>
              <button type="button" className="button outline" onClick={() => void resolvePending("cancel")}>
                <X size={14}/> Cancel
              </button>
            </div>
          )}

          {assistantError && (
            <p className="vf-error" role="alert">{assistantError}</p>
          )}

          <div className="vf-footer">
            <div className="vf-voice-btns">
              <button
                type="button"
                className={`button ${recording.status === "recording" ? "primary" : "outline"} vf-mic-btn`}
                onClick={toggleFloatingVoice}
                aria-label={recording.status === "recording" ? "Stop and send voice" : "Start voice command"}
              >
                {recording.status === "recording" ? <Square size={14}/> : <Mic size={15}/>}
                <span>{recording.status === "recording" ? "Send voice" : "Speak"}</span>
              </button>
              {isWorking && (
                <button
                  type="button"
                  className="button outline"
                  aria-label="Cancel assistant action"
                  onClick={cancelActiveWork}
                >
                  <MicOff size={14}/> Stop
                </button>
              )}
            </div>
            <form className="vf-form" onSubmit={submitText}>
              <input
                aria-label="Assistant text input"
                value={textInput}
                maxLength={1000}
                onChange={e => setTextInput(e.target.value)}
                placeholder="Ask in English, Hindi, Hinglish…"
              />
              <button type="submit" className="vf-send-btn" aria-label="Submit assistant text">
                <Send size={15}/>
              </button>
            </form>
          </div>
        </div>
      )}

      <div className="vf-launcher-row">
        <button
          type="button"
          className={`vf-launcher vf-orb-${assistantState}`}
          onClick={() => (recording.status === "recording" ? toggleFloatingVoice() : setAssistantOpen(prev => !prev))}
          aria-expanded={assistantOpen}
          aria-label="Open voice assistant"
        >
          <span className={`vf-orb vf-orb-${assistantState}`} aria-hidden="true">
            <AudioLines size={18}/>
          </span>
          <span className="vf-launcher-text">
            <strong>EventPilot AI</strong>
            <small>{stateLabels[assistantState]}</small>
          </span>
          {assistantOpen ? <ChevronDown size={16}/> : <ChevronUp size={16}/>}
        </button>
        <button
          type="button"
          className={`vf-quick-mic ${recording.status === "recording" ? "active" : ""}`}
          onClick={toggleFloatingVoice}
          aria-label={recording.status === "recording" ? "Finish recording" : "Quick voice command"}
          title="Voice command (Alt+V)"
        >
          {recording.status === "recording" ? <Square size={16}/> : <Mic size={17}/>}
        </button>
      </div>
    </aside>
  );
}
