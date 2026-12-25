import { useEffect, useRef, useState } from "react";

// Not in TypeScript's own types yet; Chrome and Safari still use the webkit name.
interface Recognition {
  lang: string;
  onresult: (event: { results: { transcript: string }[][] }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  abort(): void;
}
type RecognitionClass = new () => Recognition;
const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
const SpeechRecognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;

const ERRORS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it for this site in your browser settings.",
  "no-speech": "I didn't hear anything. Try again.",
  "audio-capture": "No microphone found.",
};

/** Turns one spoken question into text. `supported` is false in browsers without speech recognition. */
export function useVoice(onQuestion: (text: string) => void, onError: (message: string) => void) {
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  useEffect(() => () => {
    current.current?.abort();
    window.speechSynthesis?.cancel();
  }, []);

  function toggle() {
    if (listening) return current.current?.abort();
    window.speechSynthesis?.cancel(); // don't listen to our own answer
    const recognition = new SpeechRecognition!();
    recognition.lang = "en-IN";
    recognition.onresult = (event) => onQuestion(event.results[0][0].transcript);
    recognition.onerror = ({ error }) => {
      if (error !== "aborted") onError(ERRORS[error] ?? "Voice isn't working right now. Type your question instead.");
    };
    recognition.onend = () => setListening(false);
    current.current = recognition;
    recognition.start();
    setListening(true);
  }

  return { supported: !!SpeechRecognition, listening, toggle };
}

export function speak(text: string): void {
  if (!("speechSynthesis" in window)) return;
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = "en-IN";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(speech);
}
