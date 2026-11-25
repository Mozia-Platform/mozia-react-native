/**
 * FIX-02C — React Native re-exports the signup contract from @mozia/js rather than
 * owning one, so what it can verify is that the re-exported type matches what the
 * server validates. These are compile-time assertions: `npm run typecheck` fails if
 * any of them stops holding.
 *
 * Not runtime tests on purpose. The package has no React renderer in CI, and the
 * contract this file guards is a type, not a behaviour.
 */
import type { SignupParams, LoginParams, DeviceInfo } from '../src/index';

// --- the complete, valid payload compiles -----------------------------------------
const complete: SignupParams = {
  name: 'Ada Lovelace',
  email: 'ada@example.test',
  password: 'correct-horse',
  passwordConfirmation: 'correct-horse',
};
void complete;

const withDevice: SignupParams = {
  name: 'Ada',
  email: 'ada@example.test',
  password: 'correct-horse',
  passwordConfirmation: 'correct-horse',
  deviceInfo: { deviceName: 'Pixel 8', os: 'Android 14', browser: 'Chrome' },
};
void withDevice;

// --- every required field is genuinely required ------------------------------------
// @ts-expect-error passwordConfirmation is required: the server validates `confirmed`
const missingConfirmation: SignupParams = {
  name: 'Ada',
  email: 'ada@example.test',
  password: 'correct-horse',
};
void missingConfirmation;

// @ts-expect-error name is required and the SDK used not to send it at all
const missingName: SignupParams = {
  email: 'ada@example.test',
  password: 'correct-horse',
  passwordConfirmation: 'correct-horse',
};
void missingName;

// @ts-expect-error email is required, not optional as it was before FIX-02C
const missingEmail: SignupParams = {
  name: 'Ada',
  password: 'correct-horse',
  passwordConfirmation: 'correct-horse',
};
void missingEmail;

// --- the fields the SDK used to send are gone --------------------------------------
const legacyShape = {
  username: 'ada',
  password: 'correct-horse',
  data: { plan: 'free' },
};

// @ts-expect-error the pre-FIX-02C payload no longer satisfies the contract
const legacy: SignupParams = legacyShape;
void legacy;

// --- login ------------------------------------------------------------------------
const login: LoginParams = { email: 'ada@example.test', password: 'correct-horse' };
void login;

// @ts-expect-error email is required on login too
const loginWithoutEmail: LoginParams = { password: 'correct-horse' };
void loginWithoutEmail;

// --- device info is camelCase on the surface ---------------------------------------
const device: DeviceInfo = { deviceName: 'iPhone 15', os: 'iOS 17' };
void device;

// @ts-expect-error the wire name is not the SDK surface name
const wireNamedDevice: DeviceInfo = { device_name: 'iPhone 15' };
void wireNamedDevice;
