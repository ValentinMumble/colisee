import {useSyncExternalStore} from 'react';

/** Today's date as the carriers write it ("2026-12-11"), on this device's clock. */
export const today = () => new Date().toLocaleDateString('sv-SE');

const onReturn = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed);
  window.addEventListener('focus', changed);

  return () => {
    document.removeEventListener('visibilitychange', changed);
    window.removeEventListener('focus', changed);
  };
};

/** Today, looked at again each time you come back to the app: a phone keeps it open for days. */
export const useToday = (): string => useSyncExternalStore(onReturn, today);
