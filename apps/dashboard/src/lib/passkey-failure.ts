import { m } from "../paraglide/messages";

const KNOWN = "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED";
const IN_BROWSER = /^(?:ERROR_|AUTH_CANCELLED$|UNKNOWN_ERROR$)/u;

export const passkeyFailure = (
  { code = "", message }: { code?: string; message?: string },
  fallback: string,
) => {
  if (code === KNOWN) {
    return m.account_passkey_known();
  }
  return IN_BROWSER.test(code) ? fallback : (message ?? fallback);
};
