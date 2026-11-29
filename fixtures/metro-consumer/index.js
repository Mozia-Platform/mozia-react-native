// Entry point of the Metro fixture: an app that uses every runtime export of
// @mozia/react-native, so the bundle must resolve the whole package graph
// (@mozia/js, pusher-js's React Native build, netinfo) the way a real app does.
import React from 'react';
import { AppRegistry, Text } from 'react-native';
import {
  Mozia,
  MoziaError,
  MoziaProvider,
  useLiveQuery,
  useLiveQueryState,
  useMozia,
} from '@mozia/react-native';

function Screen() {
  const mozia = useMozia();
  const { status, error } = useLiveQueryState(1, 'posts', { onError: () => {} });
  const records = useLiveQuery(1, 'comments', { onError: () => {} });
  const isClient = mozia instanceof Mozia;
  const code = error instanceof MoziaError ? error.code : '';
  return React.createElement(Text, null, `${isClient} ${status} ${code} ${records.length}`);
}

function App() {
  return React.createElement(
    MoziaProvider,
    {
      config: {
        serverURL: 'https://your-mozia-server.example',
        appKey: 'public-client-key',
        reverbKey: 'reverb-key',
        reverbHost: 'reverb.your-mozia-server.example',
        reverbPort: 443,
        reverbSecure: true,
      },
    },
    React.createElement(Screen),
  );
}

AppRegistry.registerComponent('MoziaMetroConsumer', () => App);
