import { useEffect, useState } from 'react';
import type { Record as MoziaRecord } from '@mozia/js';
import { useMozia } from './MoziaProvider';

export interface UseLiveQueryOptions {
  where?: Record<string, unknown>;
  order?: string;
  onEnter?: (record: MoziaRecord) => void;
  onUpdate?: (record: MoziaRecord) => void;
  onLeave?: (record: MoziaRecord) => void;
}

/**
 * Hook to subscribe to realtime record changes for a collection.
 * Returns the current list of matching records (initially empty; populated by onEnter/onLeave).
 *
 * Note: The backend filters events server-side. For initial data, use mozia.records.query().
 */
export function useLiveQuery(
  appId: number | string,
  collection: string,
  options: UseLiveQueryOptions = {},
) {
  const mozia = useMozia();
  const [records, setRecords] = useState<MoziaRecord[]>([]);
  const { where, order, onEnter, onUpdate, onLeave } = options;

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => Promise<void>) | null = null;

    mozia.livequery
      .subscribe(appId, collection, { where, order }, {
        onEnter: (r) => {
          if (cancelled) return;
          setRecords((prev) => [...prev, r]);
          onEnter?.(r);
        },
        onUpdate: (r) => {
          if (cancelled) return;
          setRecords((prev) => prev.map((x) => (x.id === r.id ? r : x)));
          onUpdate?.(r);
        },
        onLeave: (r) => {
          if (cancelled) return;
          setRecords((prev) => prev.filter((x) => x.id !== r.id));
          onLeave?.(r);
        },
      })
      .then((fn) => {
        unsub = fn;
      });

    return () => {
      cancelled = true;
      void unsub?.();
    };
  }, [mozia, appId, collection, JSON.stringify(where), order]);

  return records;
}
