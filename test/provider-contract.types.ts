/**
 * Compile-time assertions for the provider configuration. `npm run typecheck` fails if any
 * of them stops holding.
 */
import type { ComponentProps } from 'react';
import type { MoziaProvider } from '../src/index';

type Config = ComponentProps<typeof MoziaProvider>['config'];

// --- the realtime options useLiveQuery connects with are accepted -----------------------
const realtime: Config = {
  serverURL: 'https://mozia.test',
  appKey: 'mz_js_key',
  sessionToken: 'tok',
  reverbKey: 'rk',
  reverbHost: 'ws.mozia.test',
  reverbPort: 443,
  reverbSecure: true,
};
void realtime;

// @ts-expect-error appKey is required
const missingKey: Config = { serverURL: 'https://mozia.test' };
void missingKey;

// --- @mozia/js 0.3.0 types re-exported for React Native consumers ------------------------
import type { DeleteResponse, FileAcl, FileUploadOptions, RecordAcl, RecordWriteOptions } from '../src/index';
const fileAcl: FileAcl = { read: { app_users: [1] } };
const upload: FileUploadOptions = { acl: fileAcl };
const acl: RecordAcl = { read: { public: true } };
const write: RecordWriteOptions = { acl };
const deleted: DeleteResponse = { success: true, message: 'ok' };
void upload; void write; void deleted;

// timeoutMs is a client option the provider passes through
const timed: Config = { serverURL: 'https://mozia.test', appKey: 'k', timeoutMs: 10_000 };
void timed;

// --- @mozia/js 0.4.0: the Core 1.1.2 write receipt is re-exported -------------------------
import { isReadable } from '../src/index';
import type { MoziaRecord, MoziaRecordReceipt, RecordWriteResult } from '../src/index';
const receipt: MoziaRecordReceipt = {
  id: 1, app_id: 1, collection_id: 1, readable: false, created_at: 't', updated_at: 't',
};
const asResult: RecordWriteResult = receipt;
void asResult;
// Declared, not assigned, so control flow does not narrow it before the guard does.
declare const written: RecordWriteResult;
if (isReadable(written)) {
  const record: MoziaRecord = written;
  void record.data;
} else {
  const flag: false = written.readable;
  void flag;
}
// @ts-expect-error a write result may be a receipt, which has no data
void written.data;
