// Constants for Apple's password manager native messaging helper.
// Names follow public reverse-engineering work (au2001/icloud-passwords-firefox, Apache-2.0).

export const Command = Object.freeze({
  END: 0,
  HANDSHAKE: 2,
  SET_ICON_AND_TITLE: 3,
  GET_LOGIN_NAMES_FOR_URL: 4,
  GET_PASSWORD_FOR_LOGIN_NAME: 5,
  SET_PASSWORD_FOR_LOGIN_NAME_AND_URL: 6,
  NEW_ACCOUNT_FOR_URL: 7,
  TAB_EVENT: 8,
  PASSWORDS_DISABLED: 9,
  RELOGIN_NEEDED: 10,
  LAUNCH_ICLOUD_PASSWORDS: 11,
  ICLOUD_PASSWORDS_STATE_CHANGE: 12,
  LAUNCH_PASSWORDS_APP: 13,
  GET_CAPABILITIES: 14,
  ONE_TIME_CODE_AVAILABLE: 15,
  GET_ONE_TIME_CODES: 16,
  DID_FILL_ONE_TIME_CODE: 17,
});

export const SecretSessionVersion = Object.freeze({
  SRP_WITH_OLD_VERIFICATION: 0,
  SRP_WITH_RFC_VERIFICATION: 1,
});

export const MSG = Object.freeze({
  CLIENT_KEY_EXCHANGE: 0,
  SERVER_KEY_EXCHANGE: 1,
  CLIENT_VERIFICATION: 2,
  SERVER_VERIFICATION: 3,
});

export const Action = Object.freeze({
  DELETE: 0,
  UPDATE: 1,
  SEARCH: 2,
  ADD_NEW: 3,
  MAYBE_ADD: 4,
  GHOST_SEARCH: 5,
});

export const QueryStatus = Object.freeze({
  SUCCESS: 0,
  GENERIC_ERROR: 1,
  INVALID_PARAM: 2,
  NO_RESULTS: 3,
  FAILED_TO_DELETE: 4,
  FAILED_TO_UPDATE: 5,
  INVALID_MESSAGE_FORMAT: 6,
  DUPLICATE_ITEM: 7,
  UNKNOWN_ACTION: 8,
  INVALID_SESSION: 9,
});

export const PROTOCOL_VERSION = "1.0";
export const BROWSER_NAME = "Chrome";

// Our own host name (registered by scripts/install-*.sh/.ps1, pointing at Apple's helper),
// then Apple's name as a fallback for setups where our origin was added to Apple's manifest.
// dev.passbridge.helper: the name before the rename to Keyhitch (Dec 2026), for setups made then.
export const NATIVE_HOSTS = ["dev.keyhitch.helper", "dev.passbridge.helper", "com.apple.passwordmanager"];

export class SessionInvalidError extends Error {
  constructor(msg = "Session is no longer valid") { super(msg); this.name = "SessionInvalidError"; }
}

export function statusError(status) {
  const name = Object.keys(QueryStatus).find((k) => QueryStatus[k] === status) ?? `status ${status}`;
  if (status === QueryStatus.INVALID_SESSION) return new SessionInvalidError();
  return new Error(`Helper query failed: ${name}`);
}
