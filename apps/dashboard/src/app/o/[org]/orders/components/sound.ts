import { useSyncExternalStore } from "react";

const NOTES = [784, 1047, 1319];
const NOTE_SECONDS = 0.22;
const RINGS = 3;
const RING_SECONDS = 1.1;

let audio: AudioContext | undefined;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const changed = () => {
  for (const listener of listeners) {
    listener();
  }
};

export const useSoundOn = () =>
  useSyncExternalStore(
    subscribe,
    () => audio?.state === "running",
    () => false,
  );

const playNote = (context: AudioContext, frequency: number, start: number) => {
  const note = context.createOscillator();
  const volume = context.createGain();
  note.frequency.value = frequency;
  volume.gain.setValueAtTime(0, start);
  volume.gain.linearRampToValueAtTime(0.6, start + 0.01);
  volume.gain.exponentialRampToValueAtTime(0.001, start + NOTE_SECONDS * 2);
  note.connect(volume).connect(context.destination);
  note.start(start);
  note.stop(start + NOTE_SECONDS * 2);
};

export const ring = (rings = RINGS) => {
  if (audio?.state !== "running") {
    return;
  }
  for (let time = 0; time < rings; time += 1) {
    for (const [index, frequency] of NOTES.entries()) {
      playNote(
        audio,
        frequency,
        audio.currentTime + time * RING_SECONDS + index * NOTE_SECONDS,
      );
    }
  }
};

export const turnSoundOn = async () => {
  if (!audio) {
    audio = new AudioContext();
    audio.addEventListener("statechange", changed);
  }
  await audio.resume();
  ring(1);
};

export const turnSoundOff = async () => {
  await audio?.suspend();
};
