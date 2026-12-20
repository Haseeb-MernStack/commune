import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONSENT_KEY,
  closeCookieSettings,
  openCookieSettings,
  saveChoice,
  storedChoice,
  useCookieSettingsOpen,
} from './consent';

type Gtag = (...args: unknown[]) => void;
type GtagWindow = Window & { gtag?: Gtag };

const gtagWindow = window as GtagWindow;

describe('storedChoice', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns null when no choice has been stored', () => {
    expect(storedChoice()).toBeNull();
  });

  it.each(['all', 'essential'] as const)(
    'returns a stored %s choice',
    (choice) => {
      localStorage.setItem(CONSENT_KEY, choice);

      expect(storedChoice()).toBe(choice);
    },
  );

  it('returns null for an unrecognised stored value', () => {
    localStorage.setItem(CONSENT_KEY, 'sometimes');

    expect(storedChoice()).toBeNull();
  });

  it('returns null when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });

    expect(storedChoice()).toBeNull();
  });
});

describe('saveChoice', () => {
  beforeEach(() => {
    localStorage.clear();
    gtagWindow.gtag = vi.fn<Gtag>();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete gtagWindow.gtag;
  });

  it('persists an all choice and grants every consent signal', () => {
    saveChoice('all');

    expect(localStorage.getItem(CONSENT_KEY)).toBe('all');
    expect(gtagWindow.gtag).toHaveBeenCalledWith('consent', 'update', {
      ad_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted',
      analytics_storage: 'granted',
    });
  });

  it('persists an essential choice and denies every consent signal', () => {
    saveChoice('essential');

    expect(localStorage.getItem(CONSENT_KEY)).toBe('essential');
    expect(gtagWindow.gtag).toHaveBeenCalledWith('consent', 'update', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
    });
  });

  it('still applies the choice when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });

    expect(() => saveChoice('all')).not.toThrow();
    expect(gtagWindow.gtag).toHaveBeenCalledWith(
      'consent',
      'update',
      expect.objectContaining({ analytics_storage: 'granted' }),
    );
  });

  it('does not throw when gtag is not loaded', () => {
    delete gtagWindow.gtag;

    expect(() => saveChoice('essential')).not.toThrow();
    expect(localStorage.getItem(CONSENT_KEY)).toBe('essential');
  });
});

describe('useCookieSettingsOpen', () => {
  afterEach(() => {
    act(() => closeCookieSettings());
  });

  it('tracks opening and closing the cookie settings', () => {
    const { result } = renderHook(() => useCookieSettingsOpen());

    expect(result.current).toBe(false);

    act(() => openCookieSettings());
    expect(result.current).toBe(true);

    act(() => closeCookieSettings());
    expect(result.current).toBe(false);
  });
});
