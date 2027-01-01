import { createRechop, messageOf } from "@rechop/sdk";

declare const show: (...values: unknown[]) => void;
declare const email: string;
declare const code: string;
declare const newCode: string;
declare const password: string;
declare const name: string;
declare const sessionId: string;

const rechop = createRechop({ storeId: "your-store-id" });

// #region start
rechop.account.start(); // once per page: reads the session kept by the browser
rechop.account.subscribe(() => {
  const { customer } = rechop.account.get();
  // undefined: not read yet; null: nobody signed in
  show(customer?.name, customer?.email, customer?.google);
});
// #endregion

// #region sign-up
await rechop.account.sendCode(email, "password"); // one email, one 6-digit code
await rechop.account.signUp({ email, code, password, name }); // a new account
// or, once the account exists, a new password with a new code
await rechop.account.sendCode(email, "password");
await rechop.account.resetPassword({ email, code: newCode, password });
// #endregion

// #region sign-in
const { error } = await rechop.account.signIn({ email, password });
if (error) {
  show(messageOf(error, "en")); // INVALID_CREDENTIALS, SIGN_IN_LIMIT_REACHED…
}
await rechop.account.sendCode(email); // or with a code
await rechop.account.signIn({ email, code });
// #endregion

// #region google
const { error: refused } = await rechop.account.signInWithGoogle({
  locale: "en",
});
// GOOGLE_UNAVAILABLE (hide the button), GOOGLE_LIMIT_REACHED, ORIGIN_NOT_ALLOWED
show(refused?.code);

// back on the page the customer left
const { googleError } = rechop.account.get();
if (googleError && "email" in googleError) {
  // EMAIL_CODE_REQUIRED: show the code field for googleError.email, then
  await rechop.account.signIn({ email: googleError.email, code });
}
await rechop.account.unlinkGoogle();
// #endregion

// #region signed-in
const { data: orders } = await rechop.account.orders();
await rechop.account.update({ name });
const { data: devices } = await rechop.account.sessions();
for (const device of devices ?? []) {
  show(device.id, device.via); // "code", "password" or "google"
}
const { data: closed } = await rechop.account.revokeSession(sessionId);
show(orders, closed?.current); // current: this page is now signed out
await rechop.account.refresh(); // reads the customer again
await rechop.account.signOut();
// #endregion

// #region addresses
const typing = crypto.randomUUID(); // one per address typed, the same for its read
const { data: suggestions } = await rechop.account.addresses.suggest({
  session: typing,
  input: "10 rue de Rivoli",
  country: "FR",
  language: "fr",
});
const [first] = suggestions ?? [];
if (first) {
  show(first.main, first.secondary);
  const { data: address } = await rechop.account.addresses.read({
    session: typing,
    placeId: first.id,
    language: "fr",
  });
  show(address); // { line1, postalCode, city, region }
}
// #endregion

// #region data
const { data: everything } = await rechop.account.export();
await rechop.account.sendCode(email, "deletion");
await rechop.account.delete(code); // the merchant keeps the paid orders
show(everything);
// #endregion

// #region session
createRechop({ storeId: "your-store-id", session: "memory" }); // forgotten when the page is left
// #endregion
