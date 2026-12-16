import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { MotionConfig } from 'motion/react';
import {
  EffectiveMotionMode,
  HapticKind,
  MotionPreference,
  triggerHaptic as fireHaptic,
} from '../config/motion';

interface MotionContextValue {
  preference: MotionPreference;
  effectiveMode: EffectiveMotionMode;
  prefersDeviceReduced: boolean;
  setPreference: (pref: MotionPreference) => void;
  haptic: (kind?: HapticKind) => void;
}

const MotionSettingsContext = createContext<MotionContextValue>({
  preference: 'full',
  effectiveMode: 'full',
  prefersDeviceReduced: false,
  setPreference: () => {},
  haptic: () => {},
});

const STORAGE_PREFIX = 'farmo_motion_pref_';

function readStoredPreference(uid?: string | null): MotionPreference {
  try {
    const key = `${STORAGE_PREFIX}${uid || 'guest'}`;
    const raw = localStorage.getItem(key);
    if (raw === 'full' || raw === 'reduced' || raw === 'minimal' || raw === 'device') {
      return raw;
    }
    const guestRaw = uid ? localStorage.getItem(`${STORAGE_PREFIX}guest`) : null;
    if (guestRaw === 'full' || guestRaw === 'reduced' || guestRaw === 'minimal' || guestRaw === 'device') {
      return guestRaw;
    }
  } catch {
    // ignore storage errors
  }
  return 'device';
}

export const MotionProvider: React.FC<{
  uid?: string | null;
  children: React.ReactNode;
}> = ({ uid, children }) => {
  const [preference, setPreferenceState] = useState<MotionPreference>(() => readStoredPreference(uid));
  const [prefersDeviceReduced, setPrefersDeviceReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    setPreferenceState(readStoredPreference(uid));
  }, [uid]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setPrefersDeviceReduced(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  const setPreference = useCallback(
    (next: MotionPreference) => {
      setPreferenceState(next);
      try {
        localStorage.setItem(`${STORAGE_PREFIX}${uid || 'guest'}`, next);
        if (!uid) {
          localStorage.setItem(`${STORAGE_PREFIX}guest`, next);
        }
      } catch {
        // ignore storage errors
      }
    },
    [uid],
  );

  const effectiveMode: EffectiveMotionMode = useMemo(() => {
    if (preference === 'minimal') return 'minimal';
    if (preference === 'reduced') return 'reduced';
    if (preference === 'device') {
      return prefersDeviceReduced ? 'reduced' : 'full';
    }
    return 'full';
  }, [preference, prefersDeviceReduced]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.motionMode = effectiveMode;
    }
  }, [effectiveMode]);

  const haptic = useCallback(
    (kind: HapticKind = 'tap') => {
      fireHaptic(kind, effectiveMode);
    },
    [effectiveMode],
  );

  const value = useMemo<MotionContextValue>(
    () => ({
      preference,
      effectiveMode,
      prefersDeviceReduced,
      setPreference,
      haptic,
    }),
    [preference, effectiveMode, prefersDeviceReduced, setPreference, haptic],
  );

  return (
    <MotionSettingsContext.Provider value={value}>
      <MotionConfig reducedMotion={effectiveMode === 'full' ? 'never' : 'always'}>
        {children}
      </MotionConfig>
    </MotionSettingsContext.Provider>
  );
};

export function useMotionSettings() {
  return useContext(MotionSettingsContext);
}
