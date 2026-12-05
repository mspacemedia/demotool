// Guided tour state: which step is showing (null = off), and whether it has been seen.
const SEEN_KEY = 'demotool:tourSeen';

export const tourState = { step: null as number | null, listeners: new Set<() => void>() };
const emit = () => tourState.listeners.forEach((fn) => fn());

export function startTour(): void {
  tourState.step = 0;
  emit();
}
export function setTourStep(i: number | null): void {
  tourState.step = i;
  if (i === null) {
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      // ignore
    }
  }
  emit();
}
export function tourSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}
