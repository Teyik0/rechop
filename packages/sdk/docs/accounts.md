# Customer accounts

> **Preview.** `account` and its routes may change from one minor version to the next (from 0.9 to 0.10). While your site uses them, pin the exact version of `@rechop/sdk` in your `package.json`, without `^` or `~`, and read the [release notes](https://github.com/Teyik0/rechop/releases?q=sdk-v) before you upgrade.

A customer has an account at your store: it is theirs at this merchant only, and opens nothing elsewhere. They sign in with a 6-digit code sent by email, a password, or Google; a code is also how they sign up. A guest needs no account to order: an account shows their orders and fills the checkout.

## Start

<!-- snippet: accounts.ts#start -->

```ts
rechop.account.start(); // once per page: reads the session kept by the browser
rechop.account.subscribe(() => {
  const { customer } = rechop.account.get();
  // undefined: not read yet; null: nobody signed in
  show(customer?.name, customer?.email, customer?.google);
});
```

`account.get().customer` is `undefined` until the session was read, `null` when nobody is signed in. It stays `undefined` when the read failed (offline, for example): call `account.refresh()` again, and until then `checkout.order` orders nothing rather than ordering as a guest. [React](react.md) has `useAccount`.

## Sign up, sign in

<!-- snippet: accounts.ts#sign-up -->

```ts
await rechop.account.sendCode(email, "password"); // one email, one 6-digit code
await rechop.account.signUp({ email, code, password, name }); // a new account
// or, once the account exists, a new password with a new code
await rechop.account.sendCode(email, "password");
await rechop.account.resetPassword({ email, code: newCode, password });
```

<!-- snippet: accounts.ts#sign-in -->

```ts
const { error } = await rechop.account.signIn({ email, password });
if (error) {
  show(messageOf(error, "en")); // INVALID_CREDENTIALS, SIGN_IN_LIMIT_REACHED…
}
await rechop.account.sendCode(email); // or with a code
await rechop.account.signIn({ email, code });
```

- The digits are the only thing the customer types: the SDK keeps the id of each code in the tab, and a code only does what its email says (`signIn`, `password` or `deletion`). A code lasts 10 minutes and 5 tries.
- Read who is signed in from `account.get()`, not from the answer of `signIn`: a sign-in answered after `signOut()` opens nothing.
- The answers never say whether an email has an account: a code is "sent" either way, and a wrong password, an unknown email and an account without a password answer alike (`INVALID_CREDENTIALS`).
- Ten wrong passwords close the password for an hour (`SIGN_IN_LIMIT_REACHED`), never the codes; too many codes are refused too (`CODE_LIMIT_REACHED`). Both carry `error.resetAt`.
- Choosing a new password (`resetPassword`) signs out every other device and removes a linked Google account.

## Where it works

Signing in and asking for a code must come from the browser, on a page of a domain proven for the store (see [Checkout](checkout.md#your-domain)) or on `http://localhost`: a call without the `Origin` of such a site is refused (`ORIGIN_NOT_ALLOWED`), so call them from the page, not from your server.

The session is a token kept in `localStorage`, sent as `Authorization: Bearer`, never a cookie: it works on any domain, and only from the site it was opened on. It lasts 30 days without a visit, 180 at most. Whoever holds it can use it for that store until it ends, so never put it in an address or a log.

<!-- snippet: accounts.ts#session -->

```ts
createRechop({ storeId: "your-store-id", session: "memory" }); // forgotten when the page is left
```

`session: "memory"` forgets it when the page is left. Your own `{ get, set }` must answer at once, in `get`, what `set` last wrote, and keep the token from one page to the next.

The token goes only with the calls that read the account: `account.*`, `quote` and `checkout`. The catalog never carries it, so it stays cacheable. A session that ended (`SESSION_REQUIRED`) is forgotten at once, and the cart is priced again without it.

## Several tabs

When another tab signs in to another account, `customer` is `undefined` again until that account was read, and an order confirmed meanwhile is refused (`ACCOUNT_CHANGED`) rather than placed for the other account: the customer checks it and confirms again. A sign-out in another tab signs this page out too. `signOut()` forgets the session on the device even when the server cannot be reached.

## Google

<!-- snippet: accounts.ts#google -->

```ts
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
```

`signInWithGoogle()` sends the customer to Google, which always asks which account to use, then back to **the home page of your site** (`https://your-site/`), never to another address: run `account.start()` there, as on every page. The SDK then ends the sign-in and returns the customer to the page they left, signed in. Nothing is to declare at Google and no secret is involved.

- `store().googleSignIn` says whether to show the button. Offer the code by email beside it: Google can be unavailable.
- `googleError` is what a sign-in back from Google was refused for: `GOOGLE_SIGN_IN_CANCELLED`, `GOOGLE_EMAIL_UNVERIFIED`, `GOOGLE_UNAVAILABLE`, `SIGN_IN_EXPIRED` (start again) and `EMAIL_CODE_REQUIRED`.
- `EMAIL_CODE_REQUIRED` is no failure. Google proves a mailbox by itself only for the addresses it runs (`@gmail.com` and Google Workspace). For any other address, the first sign-in with Google emails a code to it, once: `signIn({ email, code })` signs the customer in and links Google, which is enough from then on.
- A sign-in with Google joins the account that already has this email. `customer.google` says whether Google is linked, the customer gets an email each time it is, and `unlinkGoogle()` removes the link.
- The sign-in needs `sessionStorage` while the customer is at Google: where the browser keeps nothing, it answers `GOOGLE_UNAVAILABLE` without leaving the page. With `session: "memory"`, the customer stays on the home page, signed in until they leave it.

## Signed in

<!-- snippet: accounts.ts#signed-in -->

```ts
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
```

Once signed in, the cart is priced as the account's order (what this customer alone is offered, their own unpaid order counted as free), and `checkout.order({ address })` orders with the account. An order left unpaid as a guest is not replaced by one placed after signing in: its stock stays held until it expires.

`sessions()` lists the devices signed in, each with `via`, how it signed in. `revokeSession(id)` signs one out; when it was this one (`current: true`), the page is signed out at once.

## Address suggestions

<!-- snippet: accounts.ts#addresses -->

```ts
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
```

A signed-in customer gets address suggestions while typing. Send the same `session`, a UUID of your own, from the first letter to the suggestion read, then a new one.

## Their data

<!-- snippet: accounts.ts#data -->

```ts
const { data: everything } = await rechop.account.export();
await rechop.account.sendCode(email, "deletion");
await rechop.account.delete(code); // the merchant keeps the paid orders
show(everything);
```

`export()` gives everything the store holds on the customer. `delete(code)` deletes the account, after a `deletion` code; it is refused while an order awaits its payment (`ORDER_AWAITING_PAYMENT`). The merchant keeps the paid orders, which prove what was sold.
