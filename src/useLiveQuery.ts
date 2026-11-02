import { useEffect, useRef, useState } from 'react';
import type { Record as MoziaRecord } from '@mozia/js';
import { useMozia } from './MoziaProvider';

// The package compiles against lib ES2020 with no DOM, so `console` — which every React
// Native runtime provides — is not in scope. Declared narrowly here rather than widening
// the whole project's lib.
declare const console: { error: (...args: unknown[]) => void };

/** Lifecycle of a live-query subscription. */
export type LiveQueryStatus = 'subscribing' | 'subscribed' | 'error';

export interface UseLiveQueryOptions {
  where?: Record<string, unknown>;
  order?: string;
  onEnter?: (record: MoziaRecord) => void;
  onUpdate?: (record: MoziaRecord) => void;
  onLeave?: (record: MoziaRecord) => void;
  /**
   * Called when the subscription cannot be established or is lost.
   *
   * Without this, a failure is reported through `console.error` — an empty record
   * list on its own is indistinguishable from a collection that is simply empty.
   */
  onError?: (error: Error) => void;
}

export interface LiveQueryState {
  records: MoziaRecord[];
  /** The failure that stopped this subscription, or null while it is healthy. */
  error: Error | null;
  status: LiveQueryStatus;
}

function toError(cause: unknown): Error {
  if (cause instanceof Error) return cause;
  return new Error(typeof cause === 'string' ? cause : 'Live query subscription failed.');
}

/**
 * A denied subscription returns 404 — deliberately the same answer the server gives for a
 * collection that does not exist, so that a server-only collection is not confirmed. The
 * cause is almost always missing collection permissions, so say so rather than leaving a
 * developer to read 'not found' and go hunting for a typo in the collection name.
 */
function describe(error: Error): string {
  const status = (error as { status?: number }).status;

  if (status === 404) {
    return (
      `[mozia] Live query subscription was refused for this collection (404). ` +
      `Either the collection does not exist, or it has not been opened to this caller: ` +
      `an app-user session needs app_user_permissions.read and a public app key needs ` +
      `public_key_permissions.read. Nothing is granted by default.`
    );
  }

  if (status === 401) {
    return '[mozia] Live query subscription was rejected: the session token or app key is invalid or expired (401).';
  }

  return `[mozia] Live query subscription failed: ${error.message}`;
}

/**
 * Subscribe to realtime record changes, with the subscription's status and failure.
 *
 * Returns the records seen so far. For the initial page, use `mozia.records.query()` —
 * the server streams changes, not the existing contents.
 */
export function useLiveQueryState(
  appId: number | string,
  collection: string,
  options: UseLiveQueryOptions = {},
): LiveQueryState {
  const mozia = useMozia();
  const [records, setRecords] = useState<MoziaRecord[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [status, setStatus] = useState<LiveQueryStatus>('subscribing');
  const { where, order, onEnter, onUpdate, onLeave, onError } = options;

  // Held in a ref so a caller passing an inline arrow does not resubscribe every render.
  // Assigned in an effect rather than during render: an abandoned concurrent render must
  // not leave the ref holding props that were never committed. This effect is declared
  // first, so it runs before the subscribe effect below on both mount and update.
  const handlers = useRef({ onEnter, onUpdate, onLeave, onError });

  useEffect(() => {
    handlers.current = { onEnter, onUpdate, onLeave, onError };
  });

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => Promise<void>) | null = null;

    setRecords([]);
    setError(null);
    setStatus('subscribing');

    // Called for a failure at any point in the subscription's life: the initial HTTP
    // call, channel authorization, or a later transport error.
    const fail = (cause: unknown): void => {
      const err = toError(cause);

      if (!cancelled) {
        setError(err);
        setStatus('error');
      }

      if (cancelled) {
        // The screen is gone; reporting to a handler it no longer owns is noise.
        return;
      }

      if (handlers.current.onError) {
        handlers.current.onError(err);
      } else {
        // eslint-disable-next-line no-console
        console.error(describe(err), err);
      }
    };

    // `onError` is part of LiveQueryCallbacks in the current @mozia/js source but not in
    // the published 0.2.0 this package resolves against, so it is attached through a
    // narrow cast. On 0.2.0 it is an ignored extra property and the HTTP rejection path
    // below still reports denials; once @mozia/js ships onError, channel-level
    // authorization failures start reporting too. Remove the cast when the floor moves.
    const callbacks = {
      onEnter: (r: MoziaRecord) => {
        if (cancelled) return;
        setRecords((prev) => [...prev, r]);
        handlers.current.onEnter?.(r);
      },
      onUpdate: (r: MoziaRecord) => {
        if (cancelled) return;
        setRecords((prev) => prev.map((x) => (x.id === r.id ? r : x)));
        handlers.current.onUpdate?.(r);
      },
      onLeave: (r: MoziaRecord) => {
        if (cancelled) return;
        setRecords((prev) => prev.filter((x) => x.id !== r.id));
        handlers.current.onLeave?.(r);
      },
      onError: fail,
    } as Parameters<typeof mozia.livequery.subscribe>[3];

    mozia.livequery
      .subscribe(
        appId,
        collection,
        { where, order },
        callbacks,
      )
      .then((fn) => {
        // The effect can be torn down while subscribe is still in flight; without this
        // the unsubscribe handle arrives after cleanup has run and the subscription is
        // never released.
        if (cancelled) {
          void fn();
          return;
        }

        unsub = fn;
        setStatus('subscribed');
      })
      .catch(fail);

    return () => {
      cancelled = true;
      void unsub?.();
    };
  }, [mozia, appId, collection, JSON.stringify(where), order]);

  return { records, error, status };
}

/**
 * Subscribe to realtime record changes for a collection.
 *
 * Returns the records seen so far. A subscription that fails reports through
 * `options.onError`, or `console.error` when none is given — use `useLiveQueryState`
 * when the screen needs to render the failure rather than an empty list.
 */
export function useLiveQuery(
  appId: number | string,
  collection: string,
  options: UseLiveQueryOptions = {},
): MoziaRecord[] {
  return useLiveQueryState(appId, collection, options).records;
}
