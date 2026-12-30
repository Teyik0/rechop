import { env } from "@rechop/server/lib/env";
import { shopperIp } from "@rechop/server/lib/shopper-ip";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { loggerPlugin } from "@rechop/server/plugins/logger.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia, ValidationError } from "elysia";

import * as AddressModel from "../addresses/model";
import { addressService } from "../addresses/service";
import { t } from "../shared";
import { storePlugin } from "../stores/plugin";
import { GOOGLE_PREFIX } from "./constants";
import { refusalPage } from "./helpers/google";
import * as CustomerAccountModel from "./model";
import { customerAccountService } from "./service";

const accountRouter = new Elysia({
  normalize: false,
  name: "customer-account",
  prefix: "/stores/:storeId/account",
  tags: ["Customer account"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(loggerPlugin)
  .use(storePlugin)
  .post(
    "/codes",
    {
      ownSite: true,
      body: CustomerAccountModel.codeBody,
      query: CustomerAccountModel.codeQuery,
      response: { 201: CustomerAccountModel.codeSent },
      detail: {
        operationId: "send_account_code",
        description:
          "Email a 6-digit code to a customer, for one thing only: sign in, choose a password (which is also how they sign up) or delete their account. The email names the store and that thing, and carries no link. The answer is the same whether or not the email has an account: keep its id, and send it back with the digits the customer types. Call it from the customer's browser, on a page of the store: any other origin is refused (ORIGIN_NOT_ALLOWED). Asking again does not cancel the earlier codes. Too many codes for one email or from one network are refused for a while (CODE_LIMIT_REACHED).",
      },
    },
    async ({ body, query, request, server, set, shop }) => {
      const sent = await customerAccountService.sendCode({
        ...body,
        ...query,
        shop,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      });
      if (!(sent instanceof Error)) {
        set.status = 201;
      }
      return sent;
    },
  )
  .post(
    "/sessions",
    {
      ownSite: true,
      body: CustomerAccountModel.sessionBody,
      response: { 201: CustomerAccountModel.signedIn },
      detail: {
        operationId: "sign_in_customer",
        description:
          "Sign a customer in and return their session token. Four ways: email and password; email and a signIn code, which also opens the account of an email that had none; email, a password code and a new password, to sign up or to choose another password, which closes the other sessions of the account and removes a Google account linked to it; what Google returned to the home page of the site, with the secret of the tab that started it (SIGN_IN_EXPIRED once used, after a minute, or from another tab, site or store). A wrong password and an unknown email answer alike (INVALID_CREDENTIALS), and ten wrong passwords for one email close its password for an hour (SIGN_IN_LIMIT_REACHED), not its codes. A wrong, used or old code answers CODE_INVALID. Call it from the customer's browser, on a page of the store.",
      },
    },
    async ({ body, origin, request, server, set, shop }) => {
      const signedIn = await customerAccountService.enter({
        body,
        shop,
        entry: {
          origin,
          storeId: shop.id,
          userAgent: request.headers.get("user-agent"),
        },
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      });
      if (!(signedIn instanceof Error)) {
        set.status = 201;
      }
      return signedIn;
    },
  )
  .post(
    "/google",
    {
      ownSite: true,
      body: CustomerAccountModel.googleBody,
      query: CustomerAccountModel.codeQuery,
      response: { 201: CustomerAccountModel.googleStarted },
      detail: {
        operationId: "start_google_sign_in",
        description:
          "Start a sign-in with Google from a page of the store. The page draws a secret, keeps it in its tab and sends its SHA-256 as challenge; the answer is an address to send the tab to within a minute. Google shows the choice of the account, then the customer lands on the home page of the site that asked, never elsewhere, with #rechop_google= and a code in the fragment of its address: send that code with the secret to POST account/sessions to open the session. No return address is ever sent: only the tab that holds the secret can use the code. GOOGLE_UNAVAILABLE where Google is not offered, as on a preview.",
      },
    },
    async ({ body, origin, query, request, server, set, shop }) => {
      const started = await customerAccountService.startGoogle({
        ...body,
        ...query,
        origin,
        shop,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      });
      if (!(started instanceof Error)) {
        set.status = 201;
      }
      return started;
    },
  )
  .delete(
    "/google",
    {
      customer: true,
      response: { 200: CustomerAccountModel.customer },
      detail: {
        operationId: "unlink_google",
        description:
          "Remove the Google account linked to the customer's account: it no longer opens it, and the sessions it opened are closed, but the one that asks. A code sent by email always signs in, so nobody is locked out. Removing one that is not linked changes nothing.",
      },
    },
    async ({ customer, shop }) =>
      await customerAccountService.unlinkGoogle({ customer, shop }),
  )
  .get(
    "/",
    {
      customer: true,
      response: { 200: CustomerAccountModel.customer },
      detail: {
        operationId: "get_account",
        description:
          "The customer the session token signs in: read it when a page loads to know whether they still are. SESSION_REQUIRED means the token no longer works: forget it.",
      },
    },
    ({ customer: { sessionId: _sessionId, ...account } }) => account,
  )
  .patch(
    "/",
    {
      customer: true,
      body: CustomerAccountModel.updateBody,
      response: { 200: CustomerAccountModel.customer },
      detail: {
        operationId: "update_account",
        description:
          "Change the name of the account, which its next orders carry. The orders already placed keep the name they were placed with.",
      },
    },
    async ({ body, customer, shop }) =>
      await customerAccountService.update({ ...body, customer, shop }),
  )
  .get(
    "/sessions",
    {
      customer: true,
      response: { 200: t.ArrayUnbounded(CustomerAccountModel.sessionItem) },
      detail: {
        operationId: "list_account_sessions",
        description:
          "Where the customer is signed in, the latest used first: current is the session that asks.",
      },
    },
    async ({ customer, shop }) =>
      await customerAccountService.sessions({ customer, shop }),
  )
  .delete(
    "/sessions/:id",
    {
      customer: true,
      params: CustomerAccountModel.sessionParams,
      response: { 200: CustomerAccountModel.closed },
      detail: {
        operationId: "close_account_session",
        description:
          "Sign out: close a session of the customer by its id, or the one that asks with current. Its token stops working at once.",
      },
    },
    async ({ customer, params, shop }) =>
      await customerAccountService.closeSession({
        customer,
        id: params.id,
        shop,
      }),
  )
  .get(
    "/export",
    {
      customer: true,
      response: { 200: CustomerAccountModel.exported },
      detail: {
        operationId: "export_account",
        description:
          "Everything this merchant holds on the customer, as a JSON file: their account, where they are signed in, their orders, their withdrawals and their carts.",
      },
    },
    async ({ customer, set, shop }) => {
      set.headers["content-disposition"] =
        'attachment; filename="account-data.json"';
      return await customerAccountService.export({ customer, shop });
    },
  )
  .post(
    "/deletion",
    {
      customer: true,
      body: CustomerAccountModel.deletionBody,
      response: { 200: CustomerAccountModel.deleted },
      detail: {
        operationId: "delete_account",
        description:
          "Delete the account of the customer at this merchant, with a deletion code sent to their email: their name, their email, their password and their sessions go at once, and an email tells them. The orders they paid stay with the merchant, who must keep them, with the name and the address they were placed with. Refused while one of their orders awaits its payment (ORDER_AWAITING_PAYMENT).",
      },
    },
    async ({ body, customer, shop }) =>
      await customerAccountService.delete({ ...body, customer, shop }),
  );

const customerAddressRouter = new Elysia({
  normalize: false,
  name: "customer-addresses",
  prefix: "/stores/:storeId/addresses",
  tags: ["Customer account"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(loggerPlugin)
  .use(storePlugin)
  .post(
    "/suggestions",
    {
      customer: true,
      body: AddressModel.suggestionsBody,
      response: { 200: t.ArrayUnbounded(AddressModel.suggestion) },
      detail: {
        operationId: "suggest_addresses",
        description:
          "Suggest addresses while a signed-in customer types one: up to five of the country, from Google Maps, whose name must show with them. Empty when nothing matches or Google does not answer, so the address can always be typed by hand. A POST, so what people type stays out of the URLs that traces keep.",
      },
    },
    async ({ body, customer }) =>
      await addressService.suggest({ ...body, userId: customer.id }),
  )
  .post(
    "/read",
    {
      customer: true,
      body: AddressModel.readBody,
      response: { 200: AddressModel.address },
      detail: {
        operationId: "read_address",
        description: "Read the full address of a suggestion.",
      },
    },
    async ({ body, customer }) =>
      await addressService.read({ ...body, userId: customer.id }),
  );

const googleRouter = new Elysia({
  normalize: false,
  name: "customer-google",
  prefix: GOOGLE_PREFIX,
})
  .use(loggerPlugin)
  .onError(({ error }) =>
    refusalPage([], error instanceof ValidationError ? 400 : 503),
  )
  .get(
    "/start",
    { query: CustomerAccountModel.googleStart, detail: { hide: true } },
    async ({ query, request }) =>
      await customerAccountService.leaveForGoogle({
        ...query,
        cookies: request.headers.get("cookie"),
      }),
  )
  .get(
    "/callback",
    { query: CustomerAccountModel.googleCallback, detail: { hide: true } },
    async ({ query, request }) =>
      await customerAccountService.returnFromGoogle({
        ...query,
        cookies: request.headers.get("cookie"),
      }),
  );

export const customerAccountRouter = new Elysia({
  normalize: false,
  name: "customer-accounts",
})
  .use(accountRouter)
  .use(googleRouter)
  .use(customerAddressRouter);
