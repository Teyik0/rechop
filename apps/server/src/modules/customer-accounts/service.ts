import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { hashPassword } from "better-auth/crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { log } from "evlog";

import {
  customerLoginTable,
  customerTable,
  orderTable,
  organizationTable,
} from "../../../drizzle/schema";
import { SessionNotFound } from "../account/errors";
import { ordersOf } from "../account/helpers/export";
import {
  forgetCustomer,
  holdSheet,
  proveCustomer,
  renameCustomer,
} from "../customers/helpers/sheet";
import type { languageCode } from "../locales/model";
import { senderOf } from "../orders/helpers/notify";
import { StoreLocaleNotServed } from "../stores/errors";
import type { Shop } from "../stores/helpers/queries";
import {
  CodeInvalid,
  CodeNotSent,
  InvalidCredentials,
  OrderAwaitingPayment,
  PasswordCompromised,
  SessionRequired,
} from "./errors";
import type { Typed } from "./helpers/codes";
import { isRight, issueCode, takeCode, tried } from "./helpers/codes";
import { sendCode, tell } from "./helpers/emails";
import { countPasswordTry, limitCodes } from "./helpers/limits";
import { leaked, passwordMatches } from "./helpers/secrets";
import type { Entering, SignedIn } from "./helpers/sessions";
import {
  accountOf,
  closeSessions,
  openSession,
  sessionsOf,
} from "./helpers/sessions";
import type * as CustomerAccountModel from "./model";

export const customerAccountService = {
  async sendCode({
    email: typed,
    ip,
    locale: asked,
    purpose = "signIn",
    shop,
  }: CustomerAccountModel.codeBody & {
    ip?: string | null;
    locale?: languageCode;
    shop: Shop;
  }) {
    const locale =
      asked ?? shop.locales.find(({ isDefault }) => isDefault)?.code;
    if (!(locale && shop.locales.some(({ code }) => code === locale))) {
      return new StoreLocaleNotServed();
    }
    const email = typed.toLowerCase();
    const { organizationId } = shop;
    const limited = await limitCodes({
      email,
      ip,
      organizationId,
      storeId: shop.id,
    });
    if (limited) {
      return limited;
    }
    const { from, issued } = await withTenant(organizationId, async (tx) => ({
      issued: await issueCode(tx, { email, purpose, locale }),
      from: await senderOf(tx, shop.id),
    }));
    const sent =
      from && (await sendCode(email, from, { ...issued, locale, purpose }));
    return sent ? { id: issued.id } : new CodeNotSent();
  },

  async enter({
    body,
    ...entering
  }: Entering & { body: CustomerAccountModel.sessionBody }) {
    const email = body.email.toLowerCase();
    if (!("code" in body)) {
      return await this.enterByPassword({ ...entering, ...body, email });
    }
    return "password" in body
      ? await this.choosePassword({ ...entering, ...body, email })
      : await this.enterByCode({ ...entering, ...body, email });
  },

  async enterByPassword({
    email,
    entry,
    ip,
    password,
    shop,
  }: Entering & { email: string; password: string }) {
    const { organizationId } = shop;
    const counted = await countPasswordTry({
      email,
      ip,
      organizationId,
      storeId: shop.id,
    });
    if (counted instanceof Error) {
      return counted;
    }
    const held = and(
      eq(customerTable.organizationId, currentTenant),
      eq(customerTable.email, email),
      isNotNull(customerTable.emailVerifiedAt),
    );
    const readLogin = (tx: Pick<Tx, "select">) =>
      tx
        .select({
          customerId: customerTable.id,
          passwordHash: customerLoginTable.passwordHash,
        })
        .from(customerTable)
        .innerJoin(
          customerLoginTable,
          eq(customerLoginTable.customerId, customerTable.id),
        )
        .where(held);
    const [login] = await withTenant(organizationId, readLogin, SNAPSHOT);
    const right = await passwordMatches(login?.passwordHash, password);
    const signedIn =
      login &&
      right &&
      (await withTenant(organizationId, async (tx) => {
        await holdSheet(tx, email);
        const [still] = await readLogin(tx);
        if (still?.passwordHash !== login.passwordHash) {
          return;
        }
        const token = await openSession(tx, login.customerId, {
          ...entry,
          via: "password",
        });
        return { token, customer: await accountOf(tx, login.customerId) };
      }));
    if (!signedIn) {
      return new InvalidCredentials();
    }
    await counted.forgive();
    return signedIn;
  },

  async enterByCode({
    code,
    email,
    entry,
    shop,
  }: Entering & { code: Typed; email: string }) {
    return await withTenant(shop.organizationId, async (tx) => {
      await holdSheet(tx, email);
      if (!(await takeCode(tx, tried(email, "signIn", code)))) {
        return new CodeInvalid();
      }
      const sheet = await proveCustomer(tx, { email });
      const token = await openSession(tx, sheet.id, { ...entry, via: "code" });
      return { token, customer: await accountOf(tx, sheet.id) };
    });
  },

  async choosePassword({
    code,
    email,
    entry,
    name,
    password,
    shop,
  }: Entering & {
    code: Typed;
    email: string;
    name?: string;
    password: string;
  }) {
    const typed = tried(email, "password", code);
    const right = await withTenant(
      shop.organizationId,
      (tx) => isRight(tx, typed),
      SNAPSHOT,
    );
    if (!right) {
      await withTenant(shop.organizationId, (tx) => takeCode(tx, typed));
      return new CodeInvalid();
    }
    if (await leaked(password)) {
      return new PasswordCompromised();
    }
    const passwordHash = await hashPassword(password);
    const chosen = await withTenant(shop.organizationId, async (tx) => {
      await holdSheet(tx, email);
      const taken = await takeCode(tx, typed);
      if (!taken) {
        return new CodeInvalid();
      }
      const sheet = await proveCustomer(tx, { email, name: name?.trim() });
      await tx
        .insert(customerLoginTable)
        .values({ customerId: sheet.id, passwordHash })
        .onConflictDoUpdate({
          target: customerLoginTable.customerId,
          set: { passwordHash },
        });
      await closeSessions(tx, sheet.id);
      const token = await openSession(tx, sheet.id, { ...entry, via: "code" });
      return {
        signedIn: { token, customer: await accountOf(tx, sheet.id) },
        notice: sheet.existed
          ? { from: await senderOf(tx, shop.id), locale: taken.locale }
          : undefined,
      };
    });
    if (chosen instanceof Error) {
      return chosen;
    }
    if (chosen.notice) {
      tell(email, chosen.notice.from, {
        event: "passwordChanged",
        key: `customer-password/${code.id}`,
        locale: chosen.notice.locale,
      });
    }
    return chosen.signedIn;
  },

  async update({
    customer,
    name,
    shop,
  }: CustomerAccountModel.updateBody & { customer: SignedIn; shop: Shop }) {
    const { sessionId: _sessionId, ...account } = customer;
    const named = name.trim();
    const renamed = await withTenant(shop.organizationId, (tx) =>
      renameCustomer(tx, customer.id, named),
    );
    return renamed ? { ...account, name: named } : new SessionRequired();
  },

  async sessions({ customer, shop }: { customer: SignedIn; shop: Shop }) {
    return await withTenant(
      shop.organizationId,
      (tx) => sessionsOf(tx, customer),
      SNAPSHOT,
    );
  },

  async closeSession({
    customer,
    id,
    shop,
  }: {
    customer: SignedIn;
    id: string;
    shop: Shop;
  }) {
    const [closed] = await withTenant(shop.organizationId, (tx) =>
      closeSessions(tx, customer.id, {
        id: id === "current" ? customer.sessionId : id,
      }),
    );
    return closed
      ? { ...closed, current: closed.id === customer.sessionId }
      : new SessionNotFound();
  },

  async export({ customer, shop }: { customer: SignedIn; shop: Shop }) {
    return await withTenant(
      shop.organizationId,
      async (tx) => {
        const [sheet] = await tx
          .select({
            merchant: organizationTable.name,
            customerSince: customerTable.createdAt,
            emailVerifiedAt: customerTable.emailVerifiedAt,
          })
          .from(customerTable)
          .innerJoin(
            organizationTable,
            eq(organizationTable.id, customerTable.organizationId),
          )
          .where(eq(customerTable.id, customer.id));
        if (!sheet?.emailVerifiedAt) {
          return new SessionRequired();
        }
        const { merchant, ...since } = sheet;
        const { sessionId: _sessionId, ...account } = customer;
        return {
          exportedAt: new Date(),
          merchant,
          account: {
            ...account,
            ...since,
            emailVerifiedAt: sheet.emailVerifiedAt,
          },
          sessions: await sessionsOf(tx, customer),
          orders: await ordersOf(tx, customer.id),
        };
      },
      SNAPSHOT,
    );
  },

  async delete({
    code,
    customer,
    shop,
  }: CustomerAccountModel.deletionBody & { customer: SignedIn; shop: Shop }) {
    const { email, id } = customer;
    const deleted = await withTenant(shop.organizationId, async (tx) => {
      const [sheet] = await tx
        .select({ id: customerTable.id })
        .from(customerTable)
        .where(and(eq(customerTable.id, id), isNotNull(customerTable.email)))
        .for("update");
      if (!sheet) {
        return new SessionRequired();
      }
      const awaiting = await tx.$count(
        orderTable,
        and(eq(orderTable.customerId, id), eq(orderTable.status, "PENDING")),
      );
      if (awaiting) {
        return new OrderAwaitingPayment();
      }
      const taken = await takeCode(tx, tried(email, "deletion", code));
      if (!taken) {
        return new CodeInvalid();
      }
      const from = await senderOf(tx, shop.id);
      await forgetCustomer(tx, id);
      log.info({ action: "customer_deleted", customerId: id });
      return { from, locale: taken.locale };
    });
    if (deleted instanceof Error) {
      return deleted;
    }
    tell(email, deleted.from, {
      event: "accountDeleted",
      key: `customer-deleted/${id}`,
      locale: deleted.locale,
    });
    return { id };
  },
};
