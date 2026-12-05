import type React from 'react';

/** Props that make a non-button element (a list row, a card) clickable from the keyboard too: Tab to it, Enter or Space. */
export function pressable(run: () => void) {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: run,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      run();
    },
  };
}
