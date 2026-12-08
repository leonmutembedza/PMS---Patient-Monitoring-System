export type Appearance = 'light' | 'dark' | 'glass';

export function readAppearance(saved: string | null): Appearance {
  return saved === 'dark' || saved === 'glass' ? saved : 'light';
}

export function cycleAppearance(current: Appearance): Appearance {
  return current === 'light' ? 'dark' : current === 'dark' ? 'glass' : 'light';
}

export interface AppearanceShortcutInput {
  key: string;
  repeat?: boolean;
  composing?: boolean;
  defaultPrevented?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  editableTarget?: boolean;
}

export function shouldCycleAppearance(input: AppearanceShortcutInput): boolean {
  return input.key.toLowerCase() === 't' &&
    !input.repeat && !input.composing && !input.defaultPrevented &&
    !input.altKey && !input.ctrlKey && !input.metaKey && !input.shiftKey &&
    !input.editableTarget;
}
