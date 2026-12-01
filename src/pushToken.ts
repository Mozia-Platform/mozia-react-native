import { MoziaError } from '@mozia/js';
import type { AppId, DeviceType, PushProvider, PushInstallation } from '@mozia/js';
import type { Mozia } from './Mozia';

/**
 * Provider-agnostic push-token lifecycle for React Native (B3).
 *
 * This coordinates TWO independent async streams — the device's FCM/APNs token and the app-user
 * session — and keeps Core's installation in sync with whichever is current, without the app ever
 * holding a server key. It is deliberately provider-agnostic: the application obtains the token
 * from Firebase Messaging, `@react-native-firebase/messaging`, Notifee, APNs, Expo, or anything
 * else, and feeds it in. The SDK does NOT request notification permissions, initialize Firebase,
 * register for remote notifications, or present notifications — that native setup stays the app's.
 *
 * It calls only the session-scoped client self-management APIs (`mozia.installations`), so:
 *   - no server key is ever used or persisted;
 *   - the owner is always the authenticated session's app user (never asserted by the client);
 *   - a token that still belongs to another, logged-in user is refused by Core (409), never stolen.
 *
 * Correctness under concurrency (the hard part):
 *   - every client change (login / logout / account switch) and every token change bumps a
 *     generation counter;
 *   - syncs are serialized (one in-flight at a time) and coalesced, so two near-simultaneous
 *     token-refresh callbacks converge to a single installation rather than racing two registers;
 *   - an async result whose generation is stale (the session or token changed while it was in
 *     flight) is discarded, so a late callback can never bind a token to the wrong session.
 *
 * The SDK never logs the raw device token.
 */

export interface PushTokenManagerOptions {
  /** The app this device belongs to. */
  appId: AppId;
  /** The device platform, e.g. `Platform.OS === 'ios' ? 'ios' : 'android'`. */
  deviceType: DeviceType;
  /** The push transport, when known: 'apns' on iOS, 'fcm' on Android/Firebase. */
  pushType?: PushProvider;
  /** Optional app version / locale forwarded as non-identifying installation metadata. */
  appVersion?: string;
  locale?: string;
  /** Called after the installation is successfully registered or rotated for the current session. */
  onRegistered?: (installation: PushInstallation) => void;
  /**
   * Called when a sync fails for the CURRENT session+token (stale results are swallowed). Use it to
   * retry on reconnect, or to react to a 409 ownership conflict. The raw token is never included.
   */
  onError?: (error: unknown) => void;
}

/**
 * Coordinates one device's push installation against the current session and token. Framework
 * agnostic — usable from a React hook, an app-start bootstrap, or a background token-refresh
 * handler alike.
 */
export class MoziaPushTokenManager {
  private client: Mozia | null = null;
  private token: string | null = null;
  /** The token currently registered for `client` (per-session); null = nothing registered yet. */
  private registeredToken: string | null = null;
  /**
   * Bumped only when the SESSION changes (setClient / remove). An async result checks it and is
   * discarded if the session changed while it was in flight, so a late callback never binds a token
   * to the wrong session. A token change does NOT bump it: a registration that already succeeded
   * for this session stays valid, and the next token is applied as an in-place rotation rather than
   * a second registration (which would create a duplicate installation row).
   */
  private sessionGeneration = 0;
  private syncing = false;
  private pending = false;
  /** The in-flight (coalesced) sync, so callers can await the current reconciliation. */
  private current: Promise<void> = Promise.resolve();

  constructor(private readonly options: PushTokenManagerOptions) {}

  /**
   * The authenticated client changed. Pass the session-scoped client on login / account switch,
   * or `null` on logout. A new client starts a fresh session with no prior registration, so the
   * next sync registers (rather than rotates).
   */
  setClient(client: Mozia | null): void {
    if (client === this.client) return;
    this.client = client;
    this.registeredToken = null;
    this.sessionGeneration++;
    this.kick();
  }

  /**
   * The device push token changed — the initial token, or a provider refresh. Pass `null` to
   * forget it (e.g. the provider revoked it). Safe to call before authentication: the token is
   * stored and registered as soon as a session is set.
   */
  setToken(token: string | null): void {
    if (token === this.token) return;
    this.token = token;
    this.kick();
  }

  /** The token this manager currently holds (for diagnostics; callers rarely need it). */
  get currentToken(): string | null {
    return this.token;
  }

  /** Whether the current token is registered for the current session. */
  get isRegistered(): boolean {
    return this.token !== null && this.token === this.registeredToken;
  }

  /**
   * Remove this device's installation for the current session — current-device logout cleanup.
   * Idempotent: a missing or already-removed installation is not an error. Does NOT end the auth
   * session itself; call `mozia.auth.logout(appId)` for that (or `auth.logout(appId, true)` to let
   * Core remove the installation in the same request instead of calling this).
   */
  async remove(): Promise<void> {
    // Let any in-flight registration settle first, so a register that is already dispatched can't
    // resurrect the row AFTER we delete it. (A request that is only dispatched after this point is
    // prevented by bumping the session generation below.)
    await this.whenIdle();
    const client = this.client;
    this.registeredToken = null;
    this.sessionGeneration++; // invalidate any in-flight sync for the session being cleaned up
    if (!client) return;
    try {
      await client.installations.remove(this.options.appId);
    } catch (error) {
      // Already gone / no session: nothing left to clean up. Never surfaced as fatal.
      if (!(error instanceof MoziaError)) throw error;
    }
  }

  /** Re-attempt a sync, e.g. after connectivity returns following an offline failure. */
  retry(): void {
    this.kick();
  }

  /** Resolves when the current (coalesced) reconciliation settles. Useful to await on bootstrap. */
  whenIdle(): Promise<void> {
    return this.current;
  }

  /** Start a reconciliation, or fold into the one already running. */
  private kick(): void {
    if (this.syncing) {
      this.pending = true;
      return;
    }
    this.current = this.run();
  }

  private async run(): Promise<void> {
    this.syncing = true;
    try {
      do {
        this.pending = false;
        await this.syncOnce();
      } while (this.pending);
    } finally {
      this.syncing = false;
    }
  }

  private async syncOnce(): Promise<void> {
    const client = this.client;
    const token = this.token;
    const gen = this.sessionGeneration;

    // Need both an authenticated client and a token; otherwise there is nothing to do yet.
    if (!client || !token) return;
    // Already in sync for this session.
    if (token === this.registeredToken) return;

    const isRotation = this.registeredToken !== null;
    try {
      const result = isRotation
        ? await client.installations.updateToken(this.options.appId, token)
        : await client.installations.register(this.options.appId, {
          deviceToken: token,
          deviceType: this.options.deviceType,
          pushType: this.options.pushType,
          appVersion: this.options.appVersion,
          locale: this.options.locale,
        });

      // Stale: the SESSION changed while this request was in flight (logout / account switch).
      // Discard its result so it can never record a registration against the wrong session.
      if (gen !== this.sessionGeneration) return;

      this.registeredToken = token;
      this.options.onRegistered?.(result.data);
    } catch (error) {
      if (gen !== this.sessionGeneration) return; // stale failure: a newer session owns the truth
      // Unauthenticated simply means "no session yet" — not a failure the app must act on; a real
      // session change will re-drive this. Surface everything else (incl. 409 conflicts, network).
      if (error instanceof MoziaError && error.code === 'UNAUTHENTICATED') return;
      this.options.onError?.(error);
    }
  }
}

/** Convenience factory mirroring the rest of the SDK's `create*` style. */
export function createPushTokenManager(options: PushTokenManagerOptions): MoziaPushTokenManager {
  return new MoziaPushTokenManager(options);
}
