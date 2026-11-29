import { Mozia as JsMozia, MoziaError } from '@mozia/js';
import type { AppId, FileUploadOptions, LiveQueryConfig } from '@mozia/js';

// The package compiles against lib ES2020 with no DOM. These are the React Native runtime
// globals used below, declared narrowly rather than widening the whole project's lib.
declare const navigator: { product?: string } | undefined;
declare const FileReader: {
  new (): {
    result: unknown;
    error: unknown;
    onload: (() => void) | null;
    onerror: (() => void) | null;
    readAsDataURL(blob: unknown): void;
  };
};

type JsFiles = JsMozia['files'];
type UploadBlob = Parameters<JsFiles['upload']>[1];

/**
 * A file on the device, the way React Native's `FormData` takes it: what document and image
 * pickers return. `type` is required; Android refuses a file part without a content type.
 */
export interface ReactNativeFile {
  uri: string;
  name: string;
  type: string;
}

export type MoziaFiles = Omit<JsFiles, 'upload'> & {
  /**
   * Upload a file: a `{ uri, name, type }` reference or a `Blob`. Requires an app-user session.
   *
   * On React Native a `Blob` is read into a base64 `data:` URI and sent as a
   * `{ uri, name, type }` part, because React Native's networking cannot send a Blob inside
   * multipart form data. That holds the whole file in memory (as base64) during the upload:
   * for large files pass the picker's `{ uri, name, type }` instead.
   */
  upload: (
    appId: AppId,
    file: UploadBlob | ReactNativeFile,
    filename?: string,
    options?: FileUploadOptions,
  ) => ReturnType<JsFiles['upload']>;
};

const isReactNative = (): boolean =>
  typeof navigator !== 'undefined' && navigator?.product === 'ReactNative';

function isFileReference(value: unknown): value is Partial<ReactNativeFile> {
  return typeof value === 'object' && value !== null && 'uri' in value;
}

function blobToDataUri(blob: UploadBlob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('FileReader could not read the Blob.'));
    reader.readAsDataURL(blob);
  });
}

async function toUploadable(file: UploadBlob | ReactNativeFile, filename?: string): Promise<{ file: UploadBlob; filename?: string }> {
  if (isFileReference(file)) {
    const { uri, name, type } = file;
    if (typeof uri !== 'string' || uri === '' || typeof type !== 'string' || type === '') {
      throw new MoziaError('A React Native file needs a non-empty uri and type ({ uri, name, type }).', 0, 'INVALID_ARGUMENT');
    }
    const finalName = filename ?? (typeof name === 'string' && name !== '' ? name : 'file');
    // React Native's FormData takes the file name from the object, not from a third argument.
    return { file: { uri, name: finalName, type } as unknown as UploadBlob, filename: finalName };
  }
  if (!isReactNative()) {
    return { file, filename };
  }
  const blob = file as UploadBlob & { type?: string };
  const type = blob.type || 'application/octet-stream';
  const dataUri = await blobToDataUri(blob);
  // React Native's FileReader may report an empty type as application/octet-stream already;
  // keep only the base64 payload and state the type explicitly.
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1);
  const finalName = filename ?? 'file';
  return { file: { uri: `data:${type};base64,${base64}`, name: finalName, type } as unknown as UploadBlob, filename: finalName };
}

// The type of `files` on the adapted client. Declared by interface merging rather than a
// `declare` class field, which React Native's Babel preset rejects.
export interface Mozia {
  readonly files: MoziaFiles;
}

/**
 * The `@mozia/js` client, with `files.upload` adapted to React Native: it accepts a
 * `{ uri, name, type }` file reference, and on React Native sends a `Blob` as one. Everything
 * else is `@mozia/js` unchanged, and `instanceof` the `@mozia/js` `Mozia` still holds.
 */
export class Mozia extends JsMozia {

  constructor(config: LiveQueryConfig) {
    super(config);
    const base = this.files as unknown as JsFiles;
    const files: MoziaFiles = {
      ...base,
      upload: async (appId, file, filename, options) => {
        const ready = await toUploadable(file, filename);
        return base.upload(appId, ready.file, ready.filename, options);
      },
    };
    (this as { files: MoziaFiles }).files = files;
  }

  /** Create a new client with the given session token. */
  withSession(sessionToken: string): Mozia {
    return new Mozia({ ...this.config, sessionToken });
  }
}
