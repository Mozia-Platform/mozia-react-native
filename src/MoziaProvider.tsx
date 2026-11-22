import React, { createContext, useMemo } from 'react';
import { Mozia } from '@mozia/js';
import type { LiveQueryConfig } from '@mozia/js';

const MoziaContext = createContext<Mozia | null>(null);

export interface MoziaProviderProps {
  /**
   * Client configuration, including the realtime options `useLiveQuery` connects with.
   * Changing `sessionToken` (sign-in, sign-out) gives every consumer a new client.
   */
  config: LiveQueryConfig;
  children: React.ReactNode;
}

export function MoziaProvider({ config, children }: MoziaProviderProps) {
  // Keyed on the values rather than the object, so an inline `config={{...}}` does not
  // build a new client — and resubscribe every live query — on each render.
  const mozia = useMemo(() => new Mozia(config), [
    config.serverURL,
    config.appKey,
    config.sessionToken,
    config.reverbKey,
    config.reverbHost,
    config.reverbPort,
    config.reverbSecure,
    config.timeoutMs,
  ]);

  return (
    <MoziaContext.Provider value={mozia}>{children}</MoziaContext.Provider>
  );
}

export function useMozia(): Mozia {
  const mozia = React.useContext(MoziaContext);
  if (!mozia) {
    throw new Error('useMozia must be used within a MoziaProvider');
  }
  return mozia;
}
