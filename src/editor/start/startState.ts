// Whether the start screen is showing, and the "show at startup" preference.
const SHOW_KEY = 'demotool:showStart';

export const startState = { open: false, listeners: new Set<() => void>() };
const emit = () => startState.listeners.forEach((fn) => fn());

export function openStartScreen(): void {
  startState.open = true;
  emit();
}
export function closeStartScreen(): void {
  startState.open = false;
  emit();
}

export function showAtStartup(): boolean {
  try {
    return localStorage.getItem(SHOW_KEY) !== '0';
  } catch {
    return true;
  }
}
export function setShowAtStartup(on: boolean): void {
  try {
    localStorage.setItem(SHOW_KEY, on ? '1' : '0');
  } catch {
    // ignore (private mode)
  }
}
