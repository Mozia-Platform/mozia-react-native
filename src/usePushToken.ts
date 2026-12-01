import { useEffect, useRef, useState } from 'react';
import { useMozia } from './MoziaProvider';
import { MoziaPushTokenManager } from './pushToken';
import type { PushTokenManagerOptions } from './pushToken';
import type { PushInstallation } from '@mozia/js';

/**
 * Optional React binding for {@link MoziaPushTokenManager} (B3). It keeps the current app-user
 * session (the client from {@link useMozia}) and the device push token in sync with Core's
 * installation, and nothing more — no permissions, no Firebase, no native registration.
 *
 * The app owns its native push setup and supplies the token; this hook tracks login, logout and
 * account switching automatically, because the provider hands down a new client whenever the
 * session token changes. Config fields (`appId`, `deviceType`, `pushType`) are read once; keep
 * them stable.
 */
export interface UsePushTokenOptions extends PushTokenManagerOptions {}

export interface UsePushTokenResult {
  /** True once the current token is registered for the current session. */
  registered: boolean;
  /** The last non-stale error for the current session+token, or null. */
  error: unknown | null;
  /** Remove this device's installation for the current session (logout cleanup). */
  remove: () => Promise<void>;
  /** Re-attempt a sync, e.g. after connectivity returns. */
  retry: () => void;
}

export function usePushToken(deviceToken: string | null, options: UsePushTokenOptions): UsePushTokenResult {
  const mozia = useMozia();
  const [registered, setRegistered] = useState(false);
  const [error, setError] = useState<unknown | null>(null);

  // Keep the app's callbacks fresh without rebuilding the manager each render.
  const callbacks = useRef<Pick<UsePushTokenOptions, 'onRegistered' | 'onError'>>({});
  callbacks.current = { onRegistered: options.onRegistered, onError: options.onError };

  const managerRef = useRef<MoziaPushTokenManager | null>(null);
  if (managerRef.current === null) {
    managerRef.current = new MoziaPushTokenManager({
      appId: options.appId,
      deviceType: options.deviceType,
      pushType: options.pushType,
      appVersion: options.appVersion,
      locale: options.locale,
      onRegistered: (installation: PushInstallation) => {
        setRegistered(true);
        setError(null);
        callbacks.current.onRegistered?.(installation);
      },
      onError: (e: unknown) => {
        setError(e);
        callbacks.current.onError?.(e);
      },
    });
  }

  // Session changes (login / logout / account switch) arrive as a new client from the provider.
  useEffect(() => {
    setRegistered(false);
    managerRef.current!.setClient(mozia);
  }, [mozia]);

  // Token changes (initial token or a provider refresh).
  useEffect(() => {
    managerRef.current!.setToken(deviceToken);
  }, [deviceToken]);

  return {
    registered,
    error,
    remove: () => managerRef.current!.remove(),
    retry: () => managerRef.current!.retry(),
  };
}
