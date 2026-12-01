export { MoziaError, isReadable } from '@mozia/js';
export { Mozia } from './Mozia';
export type { MoziaFiles, ReactNativeFile } from './Mozia';
export type {
  MoziaConfig,
  AppId,
  AppUser,
  DeleteResponse,
  DeviceInfo,
  File,
  FileAcl,
  FileUploadOptions,
  Installation,
  LoginParams,
  Record as MoziaRecord,
  MoziaRecordReceipt,
  PaginatedResponse,
  PushPayload,
  QueryParams,
  RecordAcl,
  RecordFieldAccess,
  RecordWriteOptions,
  RecordWriteResult,
  SignupParams,
  LiveQueryCallbacks,
  LiveQueryConfig,
  LiveQueryEventPayload,
  LiveQueryEventType,
} from '@mozia/js';

export { MoziaProvider, useMozia } from './MoziaProvider';
export { useLiveQuery, useLiveQueryState } from './useLiveQuery';
export type {
  UseLiveQueryOptions,
  LiveQueryState,
  LiveQueryStatus,
} from './useLiveQuery';

// Push device-token lifecycle (B3). Provider-agnostic manager + optional React hook. The app
// supplies FCM/APNs tokens; the SDK keeps Core's session-scoped installation in sync. No server
// key is used here — privileged `MoziaServer` is intentionally NOT re-exported for mobile apps.
export { MoziaPushTokenManager, createPushTokenManager } from './pushToken';
export type { PushTokenManagerOptions } from './pushToken';
export { usePushToken } from './usePushToken';
export type { UsePushTokenOptions, UsePushTokenResult } from './usePushToken';

// The self-service installation contract, re-exported from @mozia/js for React Native consumers.
export type {
  SelfInstallationParams,
  SelfInstallationMetadata,
  PushInstallation,
  DeviceType,
  PushProvider,
} from '@mozia/js';
