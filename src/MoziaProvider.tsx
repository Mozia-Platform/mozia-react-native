import React, { createContext, useMemo } from 'react';
import { Mozia } from '@mozia/js';
import type { MoziaConfig } from '@mozia/js';

const MoziaContext = createContext<Mozia | null>(null);

export interface MoziaProviderProps {
  config: MoziaConfig;
  children: React.ReactNode;
}

export function MoziaProvider({ config, children }: MoziaProviderProps) {
  const mozia = useMemo(() => new Mozia(config), [
    config.serverURL,
    config.appKey,
    config.sessionToken,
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
