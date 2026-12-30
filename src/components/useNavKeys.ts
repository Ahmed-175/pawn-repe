import { useEffect, useRef } from 'react';

export type NavKeyAction = 'first' | 'prev' | 'next' | 'last' | 'flip';

/** Map a keyboard key to a board-navigation action (null = not a nav key). */
export function navKeyForKey(key: string): NavKeyAction | null {
  switch (key) {
    case 'ArrowLeft': return 'prev';
    case 'ArrowRight': return 'next';
    case 'Home': return 'first';
    case 'End': return 'last';
    case 'f':
    case 'F': return 'flip';
    default: return null;
  }
}

/**
 * Arrow/Home/End board navigation (and F to flip) for the lifetime of the
 * host view. Ignored while typing in a form field or with modifier keys, so
 * it never fights with normal keyboard interaction elsewhere in the app.
 */
export function useNavKeys(actions: Partial<Record<NavKeyAction, () => void>>): void {
  const ref = useRef(actions);
  ref.current = actions;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }
      const action = navKeyForKey(e.key);
      if (!action) return;
      const fn = ref.current[action];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
