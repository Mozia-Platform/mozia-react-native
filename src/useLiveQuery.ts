import { useEffect, useRef, useState } from 'react';
import type { LiveQueryCallbacks, Record as MoziaRecord } from '@mozia/js';
import { useMozia } from './MoziaProvider';

// The package compiles against lib ES2020 with no DOM, so `console` — which every React
// Native runtime provides — is not in scope. Declared narrowly here rather than widening
// the whole project's lib.
declare const console: { error: (...args: unknown[]) => void };

/**
 * Lifecycle of a live-query subscription.
 *
 * - `subscribing`: registering with the server, or registered but the realtime channel is
 *   not joined yet. No event can arrive in this state.
 * - `subscribed`: the channel is joined and events are being delivered.
 * - `error`: the subscription failed. A WebSocket outage
 *   (`REALTIME_TRANSPORT_UNAVAILABLE`) returns to `subscribed` by itself when the channel
 *   is re-joined; events published during the outage are lost. Any other error is final
 *   until the hook resubscribes (a remount, or a changed collection or query).
 */
export type LiveQueryStatus = 'subscribing' | 'subscribed' | 'error';

/** The only failure the SDK recovers from on its own: the socket reconnects and re-joins. */
const RECOVERABLE = 'REALTIME_TRANSPORT_UNAVAILABLE';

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
  /**
   * Records from realtime events. `data` is always an object: `@mozia/js` turns the list Core
   * sends for a map keyed `0..n-1`, or for a record with every field hidden, into one.
   */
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
    // Cleared by any failure other than a transport outage, so a later re-join cannot
    // paper over a refused or expired subscription.
    let recoverable = true;

    setRecords([]);
    setError(null);
    setStatus('subscribing');

    // Called for a failure at any point in the subscription's life: the initial HTTP
    // call, channel authorization, or a later transport error.
    const fail = (cause: unknown): void => {
      const err = toError(cause);
      if ((err as { code?: string }).code !== RECOVERABLE) recoverable = false;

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

    const callbacks: LiveQueryCallbacks = {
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
      // The channel is joined: first after registering, and again after each reconnect.
      onReady: () => {
        if (cancelled || !recoverable) return;
        setError(null);
        setStatus('subscribed');
      },
    };

    // Releasing a subscription is a REST call that can fail — the session may already be
    // signed out. Nothing on screen can act on that, and the server expires an abandoned
    // subscription on its own, so the rejection is dropped rather than left unhandled.
    const release = (fn: () => Promise<void>): void => {
      fn().catch(() => {});
    };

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
          release(fn);
          return;
        }

        // Registered, not yet receiving: the status moves on when onReady reports the join.
        unsub = fn;
      })
      .catch(fail);

    return () => {
      cancelled = true;
      if (unsub) release(unsub);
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
