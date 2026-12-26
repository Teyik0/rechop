import type { Purge } from "@rechop/server/lib/cdn";
import { purge } from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import { catchConstraints, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { overLimit } from "@rechop/server/lib/rate-limit";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lt,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";
import { status } from "elysia";
import { log } from "evlog";
import type Stripe from "stripe";

import {
  discountCodeTable,
  orderTable,
  productVariantTable,
  storeTable,
} from "../../../drizzle/schema";
import { removeOrdered } from "../carts/helpers/ordered";
import { customerOf, knownBuyer, openGuest } from "../customers/helpers/sheet";
import { DiscountExhausted, DiscountHeld } from "../discounts/errors";
import { limitAttempts } from "../discounts/helpers/attempts";
import { isGift } from "../discounts/helpers/engine";
import { readOffers } from "../discounts/helpers/redeem";
import { TermsChanged } from "../legal/errors";
import { readyToSell } from "../legal/helpers/seller";
import { availableLocale } from "../locales/helpers/queries";
import type { languageCode } from "../locales/model";
import { allocate } from "../locations/helpers/allocation";
import { pickupKept } from "../locations/helpers/pickup";
import {
  PaymentAccountDisconnected,
  PaymentsNotReady,
} from "../payments/errors";
import type { Payee } from "../payments/helpers/account";
import {
  orderAccount,
  ownAccount,
  stillActive,
} from "../payments/helpers/account";
import type { StorePricing } from "../price-lists/model";
import { RELINKED } from "../products/constants";
import { InsufficientStock } from "../products/errors";
import { refreshMoved } from "../products/helpers/listing";
import { lockStock, settle } from "../products/helpers/stock";
import type { uuidGuard } from "../shared";
import { shippedPricing } from "../stores/helpers/shipping";
import { planOf } from "../subscriptions/helpers/plan";
import { toRefund } from "../withdrawals/helpers/queries";
import {
  CHECKOUT_HOLD_MS,
  EU_SALES_ALERT,
  EU_SALES_LIMIT,
  EU_VAT_AREA,
  PAYMENT_READS,
  STALE_BATCH,
} from "./constants";
import {
  CheckoutInProgress,
  ChoiceOutOfStock,
  NoPaymentToRefund,
  OrderAlreadyPaid,
  OrderDisputed,
  OrderEmailNotSent,
  OrderNotFound,
  PaymentAmountMismatch,
  PaymentAmountMissing,
  PriceChanged,
  RefundFailed,
  RefundPending,
  StripeUnavailable,
} from "./errors";
import { advanceFulfillment } from "./helpers/advance";
import {
  insertOrderRows,
  lockPicked,
  orderRows,
  pickedProducts,
  planVariants,
} from "./helpers/bundles";
import type { CartItem } from "./helpers/cart";
import {
  lineInventories,
  priceCart,
  quoteChanged,
  readCovers,
  readLines,
  readOffered,
  unseenTotal,
} from "./helpers/cart";
import {
  checkedDelivery,
  deliveryPlace,
  destinationOf,
  lockDelivery,
  promisedFor,
} from "./helpers/delivery";
import { couponName, moveUses } from "./helpers/discounts";
import type { ExpiredOrder } from "./helpers/expired";
import { expiredAfter, expiredOrders } from "./helpers/expired";
import {
  heldBy,
  heldOrders,
  lockReplaced,
  overlapping,
  releaseReplaced,
  replaceable,
  unlessOverlapped,
} from "./helpers/holds";
import type { CheckoutStart, Holder } from "./helpers/holds";
import { moveParcel } from "./helpers/move";
import {
  alertPlace,
  notifyConfirmed,
  notifyParcel,
  notifyWithdrawn,
} from "./helpers/notify";
import { nextOrderNumber } from "./helpers/number";
import { admit } from "./helpers/pages";
import { lockUnshipped, putBack, shiftStock } from "./helpers/parcels";
import { accountOf, applicationFeeOf, pendingOf } from "./helpers/payee";
import {
  readOrderVersion,
  recordLatePayment,
  writePaymentState,
} from "./helpers/payment-state";
import {
  dueAt,
  find,
  findMany,
  forShopper,
  insertGiven,
  listConditions,
  listFilter,
  now,
  paidStatus,
  shippingIn,
  shopDay,
  shopToday,
  sinceShopDay,
  sortKeys,
  zone,
} from "./helpers/queries";
import { everPaid, keptAmount, largestFirst } from "./helpers/sales";
import { reachedIn, shippingPerOrder } from "./helpers/shipping";
import { splitParcels } from "./helpers/split";
import { taxesOf, taxSchemeOf, taxTotal } from "./helpers/taxes";
import { findOwnOrder } from "./helpers/tenants";
import { transitionError } from "./helpers/transitions";
import {
  DUE,
  dueReceipts,
  parcelUnsent,
  receiptUnsent,
  UNSENT,
  unsentAlerts,
  unsentEmails,
  unsentParcels,
  unsentReceiptsOf,
} from "./helpers/unsent";
import { paidAmount, refundedOrders } from "./metrics";
import * as OrderModel from "./model";
import {
  checkoutSession,
  closeStripeCheckout,
  createStripeCheckout,
  deleteStripeCoupon,
  expireUnused,
  legalNotice,
  paidOrderId,
  refundStripePayment,
  stripeItems,
  stripePaymentState,
} from "./stripe";

export const orderService = {
  async createCheckout({
    organizationId,
    storeId,
    buyer: { customerId, name: buyerName, email: buyerEmail },
    guestId,
    userId,
    ip,
    locale,
    items,
    delivery: chosen,
    addressConfirmed,
    discountCode,
    origin,
    expected,
    placedBy,
    start,
    termsId,
    ...sentPages
  }: Omit<OrderModel.checkoutBody, "delivery" | "guest"> & {
    delivery: OrderModel.deliveryChoice;
    discountCode?: string;
    buyer: { customerId: string | null; email: string; name: string };
    guestId?: string;
    ip?: string | null;
    items: OrderModel.cartItem[];
    locale: languageCode;
    organizationId: string;
    origin: string | null;
    placedBy: string | null;
    storeId: string;
    userId: string | null;
    start: CheckoutStart;
  }) {
    const pages = await admit({ id: storeId, organizationId }, sentPages, {
      customerId,
      ip,
      origin,
    });
    if (pages instanceof Error) {
      return pages;
    }
    const holder = { customerId, guestId, storeId };
    const asked = new Date();
    const account = await withTenant(
      organizationId,
      async (tx) => {
        const unavailable = await availableLocale(tx, locale);
        if (unavailable) {
          return unavailable;
        }
        const place = await deliveryPlace(tx, storeId, chosen, asked);
        if (place instanceof Error) {
          return place;
        }
        const own = await ownAccount(tx);
        if (own?.status !== "ACTIVE") {
          return new PaymentsNotReady();
        }
        const ready = await readyToSell(tx, locale);
        if (ready instanceof Error) {
          return ready;
        }
        const taxed = await taxSchemeOf(tx, storeId, ready.seller, place);
        if (taxed instanceof Error) {
          return taxed;
        }
        return ready.termsId === termsId
          ? { ...own, seller: ready.seller, plan: await planOf(tx) }
          : new TermsChanged(ready.termsId);
      },
      SNAPSHOT,
    );
    if (account instanceof Error) {
      return account;
    }
    const onAccount = { stripeAccount: account.stripeAccountId };
    const delivery = await checkedDelivery(
      { organizationId, storeId, ip, userId },
      chosen,
      addressConfirmed,
    );
    if (delivery instanceof Error) {
      return delivery;
    }
    const lineItems = items.map((item, index) => ({
      ...item,
      key: String(index),
    }));
    const readCode = async (
      tx: Tx,
      store: StorePricing,
      releasing?: SQL,
      lock = false,
    ) =>
      await readOffers(
        tx,
        {
          code: discountCode,
          locale,
          store,
          customerId:
            customerId ??
            (discountCode ? await knownBuyer(tx, buyerEmail) : undefined),
          guest: customerId === null,
          variantIds: items.map(({ variantId }) => variantId),
          releasing,
        },
        lock,
      );
    const refuse = <Refusal extends Error>(refusal: Refusal) =>
      this.namingOverlap(refusal, organizationId, holder, start);
    let quoteItems: CartItem[] = lineItems;
    const quoteCart = async () => {
      const quoted = await withTenant(
        organizationId,
        async (tx) => {
          const pricing = await shippedPricing(
            tx,
            storeId,
            destinationOf(delivery),
          );
          if (pricing instanceof Error) {
            return pricing;
          }
          const promised = await promisedFor(tx, pricing, delivery, asked);
          if (promised instanceof Error) {
            return promised;
          }
          const offers = await readCode(tx, pricing, replaceable(holder));
          if (offers instanceof Error) {
            return offers;
          }
          const priced = priceCart(
            lineItems,
            await readOffered(
              tx,
              lineItems,
              offers,
              locale,
              pricing,
              await heldBy(tx, holder, pricing.stockPoolId),
            ),
            offers,
          );
          return priced instanceof Error
            ? priced
            : {
                ...priced,
                currency: pricing.currency,
                promised,
              };
        },
        SNAPSHOT,
      );
      if (!(quoted instanceof Error)) {
        quoteItems = [
          ...lineItems,
          ...quoted.lines.flatMap(({ key, variantId, quantity }) =>
            isGift(key) ? [{ key, variantId, quantity }] : [],
          ),
        ];
      }
      return quoted;
    };
    const limited = discountCode && (await limitAttempts({ ip, userId }));
    if (limited) {
      return await refuse(limited);
    }
    let quote = await quoteCart();
    if (
      quote instanceof InsufficientStock ||
      quote instanceof ChoiceOutOfStock ||
      quote instanceof DiscountExhausted
    ) {
      await this.reconcileExpired(
        organizationId,
        quote instanceof DiscountExhausted ? discountCode : undefined,
      );
      quote = await quoteCart();
    }
    if (quote instanceof Error) {
      return await refuse(quote);
    }
    const unseen = unseenTotal(quote, expected);
    if (unseen) {
      return await refuse(unseen);
    }
    const orderId = Bun.randomUUIDv7();
    const expiresAt = new Date(Date.now() + CHECKOUT_HOLD_MS);
    const applicationFeeAmount = applicationFeeOf(
      quote.totalAmount,
      account.plan,
    );
    const checkout = await createStripeCheckout({
      ...onAccount,
      orderId,
      applicationFeeAmount,
      items: stripeItems(
        quote,
        await withTenant(
          organizationId,
          (tx) =>
            readCovers(tx, [
              ...new Set(quote.lines.map(({ variantId }) => variantId)),
            ]),
          SNAPSHOT,
        ),
        locale,
      ),
      email: buyerEmail,
      expiresAt,
      pages,
      locale,
      notice: legalNotice({
        locale,
        promised: quote.promised,
        seller: account.seller,
        servedAt: pages.servedAt,
      }),
      discount: quote.discountAmount
        ? { name: couponName(quote.promotions), amount: quote.discountAmount }
        : undefined,
    });
    if (!checkout) {
      return await refuse(new StripeUnavailable());
    }

    let restocked: Purge = {};
    let replacedCoupons: { couponId: string; stripeAccountId: string }[] = [];
    let placed = false;
    try {
      const { closed, inProgress } = await this.closeHolds(
        organizationId,
        holder,
        start,
      );
      if (inProgress) {
        return new CheckoutInProgress();
      }
      const result = await settle(() =>
        catchConstraints(
          [CheckoutInProgress, DiscountExhausted, DiscountHeld],
          withTenant(organizationId, async (tx) => {
            const replaced = await lockReplaced(tx, closed);
            if (!(await stillActive(tx, account.id))) {
              return new PaymentsNotReady();
            }
            const locks = await lockDelivery(
              tx,
              storeId,
              delivery,
              account.seller,
              replaced.stock.map(({ locationId }) => locationId),
              asked,
            );
            if (locks instanceof Error) {
              return locks;
            }
            const { first, pool, pricing, promised, sent } = locks;
            const seen = await readLines(tx, quoteItems, locale, pricing);
            const locked = await lockStock(tx, [
              ...lineInventories(seen),
              ...replaced.stock.flatMap(({ inventoryId }) => inventoryId ?? []),
            ]);
            await tx
              .select({ id: productVariantTable.id })
              .from(productVariantTable)
              .where(
                inArray(productVariantTable.id, [
                  ...new Set([
                    ...quoteItems.map(({ variantId }) => variantId),
                    ...planVariants(seen.plans),
                  ]),
                ]),
              )
              .orderBy(asc(productVariantTable.id))
              .for("share");
            const offers = await unlessOverlapped(tx, holder, start, () =>
              readCode(tx, pricing, replaced.releasing, true),
            );
            if (offers instanceof Error) {
              return offers;
            }
            await lockPicked(tx, pickedProducts(seen.plans), {
              memberships: false,
            });
            const read = await readLines(
              tx,
              quoteItems,
              locale,
              pricing,
              replaced.stock.filter(({ locationId }) =>
                pool.includes(locationId),
              ),
            );
            if (lineInventories(read).some((id) => !locked.has(id))) {
              return RELINKED;
            }
            const cart = priceCart(lineItems, read, offers);
            if (cart instanceof Error) {
              return cart;
            }
            if (quoteChanged({ ...cart, promised }, quote)) {
              return new PriceChanged();
            }
            const rows = orderRows(cart.lines, read.plans, read.linksOf, {
              orderId,
              newId: Bun.randomUUIDv7,
              taxScheme: sent.taxScheme,
            });
            const freed = await releaseReplaced(tx, replaced);
            const taken = await allocate(
              tx,
              pricing.stockPoolId,
              rows.stock,
              Bun.randomUUIDv7,
              pricing.pickupLocationId,
            );
            restocked = await refreshMoved(
              tx,
              [...freed, ...(await shiftStock(tx, taken, "reserve"))],
              organizationId,
            );
            replacedCoupons = replaced.coupons;
            await moveUses(tx, cart.code?.codeId, 1);
            await tx.insert(orderTable).values({
              id: orderId,
              storeId,
              number: await nextOrderNumber(tx, storeId),
              customerId,
              guestId,
              buyerName,
              buyerEmail,
              locale,
              currency: pricing.currency,
              paymentAccountId: account.id,
              stripeSessionId: checkout.id,
              expiresAt,
              subtotalAmount: cart.subtotalAmount,
              shippingAmount: cart.shippingAmount,
              discountAmount: cart.discountAmount,
              discountCodeId: cart.code?.codeId,
              discountCode: cart.code?.code,
              stripeCouponId: checkout.couponId,
              taxAmount: taxTotal(
                taxesOf([...rows.items, ...rows.children], cart.shippingAmount),
              ),
              totalAmount: cart.totalAmount,
              applicationFeeAmount,
              ...sent,
              termsId,
              sellerId: account.seller.id,
              placedBy,
              withdrawalUrl: pages.withdrawalUrl.href,
            });
            await insertGiven(tx, orderId, cart.promotions);
            await insertOrderRows(tx, {
              ...rows,
              ...splitParcels(
                orderId,
                { taken, untracked: rows.untracked },
                first,
                Bun.randomUUIDv7,
              ),
            });
            return orderId;
          }),
        ),
      );
      placed = !(result instanceof Error);
      if (result instanceof Error) {
        return await refuse(result);
      }
      await purge(organizationId, restocked);
      await Promise.all(
        replacedCoupons.map(({ couponId, ...payee }) =>
          deleteStripeCoupon(couponId, accountOf(payee)),
        ),
      );
      return status("Created", {
        order: forShopper(
          (await findOwnOrder(organizationId, {
            id: orderId,
          })) as OrderModel.orderResult,
        ),
        checkoutUrl: checkout.url,
      });
    } finally {
      if (!placed) {
        await expireUnused(checkout.id, onAccount);
        if (checkout.couponId) {
          await deleteStripeCoupon(checkout.couponId, onAccount);
        }
      }
    }
  },

  async overlapped(
    organizationId: string,
    holder: Holder,
    start: CheckoutStart,
  ) {
    const newer = await withTenant(organizationId, (tx) =>
      heldOrders(tx, overlapping(holder, start)),
    );
    await Promise.all(
      newer.map(async ({ id, sessionId, status: reached, ...account }) => {
        if (reached !== "PENDING") {
          return;
        }
        const payee = { organizationId, ...account };
        try {
          const session = await checkoutSession(sessionId, accountOf(payee));
          await this.settlePaid(payee, id, session);
        } catch (error) {
          log.warn({ message: "Overlapping order not settled", id, error });
        }
      }),
    );
    return newer.length > 0;
  },

  async namingOverlap<Refusal extends Error>(
    refusal: Refusal,
    organizationId: string,
    holder: Holder,
    start: CheckoutStart,
  ) {
    return (await this.overlapped(organizationId, holder, start))
      ? new CheckoutInProgress()
      : refusal;
  },

  async closeHolds(
    organizationId: string,
    holder: Holder,
    start: CheckoutStart,
  ) {
    if (await this.overlapped(organizationId, holder, start)) {
      return { closed: [], inProgress: true };
    }
    const held = await withTenant(organizationId, (tx) =>
      heldOrders(
        tx,
        sql`${replaceable(holder)} and ${inArray(orderTable.id, start.standing)}`,
      ),
    );
    const outcomes = await Promise.all(
      held.map(async ({ id, sessionId, disconnected, ...account }) => {
        if (disconnected) {
          return { closed: [id], inProgress: false };
        }
        const payee = { organizationId, ...account };
        try {
          if (await closeStripeCheckout(sessionId, accountOf(payee))) {
            return { closed: [id], inProgress: false };
          }
          const session = await checkoutSession(sessionId, accountOf(payee));
          return {
            closed: [],
            inProgress: await this.settlePaid(payee, id, session),
          };
        } catch (error) {
          log.warn({ message: "Held order not released", id, error });
          return { closed: [], inProgress: true };
        }
      }),
    );
    return {
      closed: outcomes.flatMap(({ closed }) => closed),
      inProgress: outcomes.some(({ inProgress }) => inProgress),
    };
  },

  async settlePaid(payee: Payee, id: string, session: Stripe.Checkout.Session) {
    const paid = await this.settleSession(payee, id, session);
    if (paid) {
      this.emailSoon(payee.organizationId);
    }
    return paid;
  },

  async emailSoon(organizationId: string) {
    try {
      await this.sendUnsent(organizationId);
    } catch (error) {
      log.error({ message: "Order emails not sent", organizationId, error });
    }
  },

  async settleSession(
    payee: Payee,
    id: string,
    session: Stripe.Checkout.Session,
  ) {
    if (session.status !== "complete" || session.payment_status === "unpaid") {
      return false;
    }
    const paid = await this.handleOrderPaid(payee, {
      id,
      stripeSessionId: session.id,
      stripePaymentIntentId:
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : null,
      amountTotal: session.amount_total,
    });
    return !(paid instanceof Error);
  },

  async settleReturn({
    organizationId,
    sessionId,
    storeId,
  }: OrderModel.returnBody & { organizationId: string; storeId: string }) {
    const [held] = await withTenant(organizationId, (tx) =>
      heldOrders(
        tx,
        sql`${eq(orderTable.storeId, storeId)} and ${eq(orderTable.stripeSessionId, sessionId)}`,
      ),
    );
    if (!held) {
      return new OrderNotFound();
    }
    const { id, paymentAccountId, stripeAccountId } = held;
    if (
      held.status !== "PENDING" ||
      (await overLimit("return:session", sessionId))
    ) {
      return {
        orderId: id,
        orderNumber: held.number,
        status: held.status,
        deliveryMethod: held.delivery,
        pickupAt: held.pickupAt,
        timeZone: held.pickup?.timeZone ?? null,
      };
    }
    const payee = { organizationId, paymentAccountId, stripeAccountId };
    try {
      const session = await checkoutSession(sessionId, accountOf(payee));
      await this.settlePaid(payee, id, session);
    } catch (error) {
      log.warn({ message: "Returned order not settled", id, error });
    }
    const order = await findOwnOrder(organizationId, { id });
    return order
      ? {
          orderId: id,
          orderNumber: order.number,
          status: order.status,
          deliveryMethod: order.delivery.method,
          pickupAt: order.pickupAt,
          timeZone:
            order.delivery.method === "PICKUP" ? order.delivery.timeZone : null,
        }
      : new OrderNotFound();
  },

  async reconcileExpired(organizationId: string, discountCode?: string) {
    const expired = await withTenant(organizationId, (tx) =>
      expiredOrders(
        tx,
        discountCode
          ? inArray(
              orderTable.discountCodeId,
              tx
                .select({ id: discountCodeTable.id })
                .from(discountCodeTable)
                .where(eq(discountCodeTable.code, discountCode)),
            )
          : undefined,
        sql`random()`,
      ),
    );
    await this.settleExpired(organizationId, expired);
    this.emailSoon(organizationId);
  },

  async settleAllExpired(
    organizationId: string,
    after?: ExpiredOrder,
  ): Promise<void> {
    const expired = await withTenant(organizationId, (tx) =>
      expiredOrders(
        tx,
        after && expiredAfter(after),
        asc(orderTable.expiresAt),
        asc(orderTable.id),
      ),
    );
    await this.settleExpired(organizationId, expired);
    if (expired.length === STALE_BATCH) {
      await this.settleAllExpired(organizationId, expired.at(-1));
    }
  },

  async settleExpired(organizationId: string, expired: ExpiredOrder[]) {
    await Promise.all(
      expired.map(
        async ({
          id,
          sessionId,
          paymentAccountId,
          stripeAccountId,
          disconnected,
        }) => {
          const payee = { organizationId, paymentAccountId, stripeAccountId };
          try {
            if (disconnected) {
              await this.cancelPending(
                payee,
                { id, stripeSessionId: sessionId },
                { onStripe: false },
              );
              return;
            }
            const session = await checkoutSession(sessionId, accountOf(payee));
            await this.settleSession(payee, id, session);
            if (session.status === "expired") {
              await this.cancelPending(payee, {
                id,
                stripeSessionId: sessionId,
              });
            }
          } catch (error) {
            log.warn({ message: "Expired order not settled", id, error });
          }
        },
      ),
    );
  },

  async sendUnsent(organizationId: string) {
    const { orders, parcels } = await withTenant(
      organizationId,
      unsentEmails,
      SNAPSHOT,
    );
    for (const { id, paidAt, ...payee } of orders) {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time stays under the rate limit of Resend
      await this.confirm({ organizationId, ...payee }, id);
    }
    for (const parcel of parcels) {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time stays under the rate limit of Resend
      await notifyParcel(organizationId, parcel);
    }
    await this.sendReceipts(organizationId);
  },

  async sendReceipts(organizationId: string) {
    try {
      const receipts = await withTenant(organizationId, dueReceipts, SNAPSHOT);
      for (const receipt of receipts) {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time stays under the rate limit of Resend
        await notifyWithdrawn(organizationId, receipt.id);
      }
    } catch (error) {
      log.error({ message: "Receipts not sent", organizationId, error });
    }
  },

  async sendEmails({
    id,
    organizationId,
  }: uuidGuard & { organizationId: string }) {
    const { account, parcels, receipts } = await withTenant(
      organizationId,
      async (tx) => ({
        account: await orderAccount(tx, id),
        parcels: await unsentParcels(tx, id),
        receipts: await unsentReceiptsOf(tx, id),
      }),
      SNAPSHOT,
    );
    if (!account) {
      return new OrderNotFound();
    }
    const payee = {
      organizationId,
      paymentAccountId: account.id,
      stripeAccountId: account.stripeAccountId,
    };
    let sent = await this.confirm(payee, id, UNSENT);
    for (const parcel of parcels) {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time stays under the rate limit of Resend
      const told = await notifyParcel(organizationId, parcel, parcelUnsent);
      sent &&= told;
    }
    for (const receipt of receipts) {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time stays under the rate limit of Resend
      const told = await notifyWithdrawn(
        organizationId,
        receipt.id,
        receiptUnsent,
      );
      sent &&= told;
    }
    return sent
      ? await this.getById({ id, organizationId })
      : new OrderEmailNotSent();
  },

  async handleOrderPaid(
    payee: Payee,
    {
      id,
      stripeSessionId,
      stripePaymentIntentId,
      amountTotal,
    }: {
      amountTotal: number | null;
      id: string;
      stripePaymentIntentId: string | null;
      stripeSessionId: string;
    },
  ) {
    if (amountTotal === null) {
      return new PaymentAmountMissing();
    }
    const { organizationId } = payee;
    const paid = await withTenant(organizationId, async (tx) => {
      const [order] = await tx
        .select({
          buyerEmail: orderTable.buyerEmail,
          couponId: orderTable.stripeCouponId,
          currency: orderTable.currency,
          storeId: orderTable.storeId,
          customerId: orderTable.customerId,
          discountCodeId: orderTable.discountCodeId,
          pickup: orderTable.pickup,
          pickupAt: orderTable.pickupAt,
          orderedAt: orderTable.createdAt,
        })
        .from(orderTable)
        .where(
          and(
            pendingOf(payee, { id, stripeSessionId }),
            eq(orderTable.totalAmount, amountTotal),
          ),
        )
        .for("no key update");
      if (!order) {
        return;
      }
      const { buyerEmail, customerId, orderedAt, pickup, pickupAt, ...cart } =
        order;
      const collectedAt =
        pickup && pickupAt
          ? await pickupKept(tx, pickup, { at: pickupAt, orderedAt })
          : undefined;
      await tx
        .update(orderTable)
        .set({
          status: "PAID",
          stripePaymentIntentId,
          paidAt: now,
          pickupAt: collectedAt,
          customerId: customerId ?? (await openGuest(tx, buyerEmail)),
        })
        .where(eq(orderTable.id, id));
      if (customerId) {
        await removeOrdered(tx, { ...cart, customerId, orderId: id });
      }
      return order;
    });
    if (paid) {
      paidAmount.record(amountTotal, { currency: paid.currency });
    }
    if (paid?.couponId) {
      await deleteStripeCoupon(paid.couponId, accountOf(payee));
    }
    const order = await findOwnOrder(organizationId, { id, stripeSessionId });
    if (!order) {
      return new OrderNotFound();
    }
    if (order.status === "PENDING" && order.totalAmount !== amountTotal) {
      log.error({ message: "Paid amount differs from the order total", id });
      if (
        !stripePaymentIntentId ||
        (await refundStripePayment(stripePaymentIntentId, accountOf(payee), {
          withFee: order.applicationFeeAmount > 0,
        })) === "succeeded"
      ) {
        await this.cancelPending(payee, { id, stripeSessionId });
      }
      return new PaymentAmountMismatch();
    }
    if (
      order.status === "CANCELLED" &&
      order.refundedAmount < order.totalAmount &&
      stripePaymentIntentId
    ) {
      return await this.refundLatePayment(payee, order, {
        amountTotal,
        stripePaymentIntentId,
      });
    }
    return order;
  },

  async confirm(payee: Payee, id: string, unsent = DUE) {
    const { organizationId } = payee;
    const { alerts, order } = await withTenant(
      organizationId,
      async (tx) => {
        const [found] = await tx
          .select({
            stripePaymentIntentId: orderTable.stripePaymentIntentId,
            unconfirmed: sql<boolean>`${unsent.confirmation}`,
          })
          .from(orderTable)
          .where(eq(orderTable.id, id));
        return {
          alerts: await unsentAlerts(tx, id, unsent.alert),
          order: found,
        };
      },
      SNAPSHOT,
    );
    if (!(order && (order.unconfirmed || alerts.length))) {
      return true;
    }
    try {
      if (order.stripePaymentIntentId) {
        await this.syncPayment(payee, order.stripePaymentIntentId);
      }
    } catch (error) {
      log.warn({
        message: "Order emails not sent yet: its refunds could not be read",
        id,
        error,
      });
      return false;
    }
    let sent = await notifyConfirmed(organizationId, id, unsent.confirmation);
    for (const parcel of alerts) {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time stays under the rate limit of Resend
      const told = await alertPlace(organizationId, parcel, unsent.alert);
      sent &&= told;
    }
    return sent;
  },

  async refundLatePayment(
    payee: Payee,
    order: OrderModel.orderResult,
    {
      amountTotal,
      stripePaymentIntentId,
    }: { amountTotal: number; stripePaymentIntentId: string },
  ) {
    const { id } = order;
    const recorded = order.totalAmount === amountTotal;
    const account = await withTenant(payee.organizationId, async (tx) => {
      if (recorded) {
        await recordLatePayment(tx, id, stripePaymentIntentId);
      }
      return await orderAccount(tx, id);
    });
    if (account?.status === "DISCONNECTED") {
      log.error({
        message: "Late payment out of reach, to refund by hand",
        id,
      });
      return order;
    }
    log.warn({ message: "Payment of a cancelled order refunded", id });
    const refund = await refundStripePayment(
      stripePaymentIntentId,
      accountOf(payee),
      { withFee: order.applicationFeeAmount > 0 },
    );
    if (refund === null || refund === "failed") {
      return new RefundFailed();
    }
    return recorded
      ? await this.syncPayment(payee, stripePaymentIntentId)
      : order;
  },

  async cancelPending(
    payee: Payee,
    where: { id: string; stripeSessionId?: string },
    { onStripe = true } = {},
  ) {
    const { organizationId } = payee;
    const { restocked, couponId } = await withTenant(
      organizationId,
      async (tx) => {
        const [cancelled] = await tx
          .update(orderTable)
          .set({ status: "CANCELLED", closedAt: now })
          .where(pendingOf(payee, where))
          .returning({
            couponId: orderTable.stripeCouponId,
            codeId: orderTable.discountCodeId,
          });
        if (!cancelled) {
          return { restocked: {}, couponId: null };
        }
        const taken = await lockUnshipped(tx, where.id);
        await moveUses(tx, cancelled.codeId, -1);
        const released = await putBack(tx, where.id, taken, organizationId);
        return { restocked: released, couponId: cancelled.couponId };
      },
    );
    await purge(organizationId, restocked);
    if (couponId && onStripe) {
      await deleteStripeCoupon(couponId, accountOf(payee));
    }
  },

  async cancelDisconnected(payee: Payee) {
    const pending = await withTenant(
      payee.organizationId,
      (tx) =>
        tx
          .select({ id: orderTable.id })
          .from(orderTable)
          .where(pendingOf(payee, {})),
      SNAPSHOT,
    );
    await Promise.all(
      pending.map(({ id }) =>
        this.cancelPending(payee, { id }, { onStripe: false }),
      ),
    );
  },

  async get({
    skip = 0,
    take = 25,
    sortBy = "createdAt",
    sortDir = "desc",
    organizationId,
    ...filters
  }: OrderModel.getQuery & { organizationId: string }) {
    const direction = sortDir === "asc" ? asc : desc;
    return await withTenant(
      organizationId,
      async (tx) => {
        const ids = await tx
          .select({ id: orderTable.id })
          .from(orderTable)
          .where(listFilter(filters))
          .orderBy(direction(sortKeys[sortBy]), direction(orderTable.id))
          .offset(skip)
          .limit(take);
        return await findMany(
          ids.map(({ id }) => id),
          tx,
        );
      },
      SNAPSHOT,
    );
  },

  async placedBy({
    organizationId,
    storeId,
    userId,
    delivery,
    guest,
    skip = 0,
    take = 25,
  }: OrderModel.shopperQuery & {
    organizationId: string;
    storeId: string;
    userId: string;
  }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const customerId = await customerOf(tx, userId);
        if (!customerId) {
          return [];
        }
        const ids = await tx
          .select({ id: orderTable.id })
          .from(orderTable)
          .where(
            and(
              listFilter({
                storeId,
                customerId,
                delivery,
                status: ["PAID", "REFUNDED"],
              }),
              guest === undefined
                ? undefined
                : sql`(${orderTable.guestId} is not null) = ${guest}`,
            ),
          )
          .orderBy(desc(orderTable.createdAt), desc(orderTable.id))
          .offset(skip)
          .limit(take);
        const placed = await findMany(
          ids.map(({ id }) => id),
          tx,
        );
        return placed.map(forShopper);
      },
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    q,
    customerId,
    storeId,
    locationId,
    inventoryId,
    discountId,
    withdrawal,
    delivery,
    ...filters
  }: OrderModel.facetsQuery & { organizationId: string }) {
    const { createdAt } = orderTable;
    const progress = shippingPerOrder({ inventoryId, locationId });
    const { status: byStatus, period } = listConditions(filters);
    const is = (orderStatus: OrderModel.OrderStatus) =>
      and(
        eq(orderTable.status, orderStatus),
        filters.shipping &&
          shippingIn(reachedIn(progress, filters.shipping), [orderStatus]),
      );
    const ships = (shipping: OrderModel.ShippingStatus) =>
      shippingIn(reachedIn(progress, [shipping]), filters.status);
    const paidAnd = (shipping: OrderModel.ShippingStatus) =>
      and(paidStatus, reachedIn(progress, [shipping]));
    const by = (method: OrderModel.DeliveryMethod) =>
      eq(orderTable.delivery, method);
    const arrivedAt = locationId
      ? sql`greatest(${orderTable.paidAt}, ${progress.givenAt})`
      : orderTable.paidAt;
    const counted = (...where: (SQL | undefined)[]) =>
      sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;
    const summed = (where: SQL | undefined) =>
      sql<number>`coalesce(sum(${keptAmount}) filter (where ${where}), 0)`.mapWith(
        Number,
      );
    const searched = listFilter({
      q,
      customerId,
      storeId,
      locationId,
      inventoryId,
      discountId,
      withdrawal,
      delivery,
    });
    const days = OrderModel.REVENUE_DAYS["30d"];
    const readOnce = (day: SQL) => sql`(select ${day})`;
    const start = readOnce(sinceShopDay(days - 1));
    const recent = gte(createdAt, start);
    const previous = and(
      gte(createdAt, readOnce(sinceShopDay(2 * days - 1))),
      lt(createdAt, start),
    );
    const [[row], byCurrency] = await withTenant(
      organizationId,
      (tx) =>
        Promise.all([
          tx
            .select({
              status: {
                PENDING: counted(is("PENDING"), period),
                PAID: counted(is("PAID"), period),
                CANCELLED: counted(is("CANCELLED"), period),
                REFUNDED: counted(is("REFUNDED"), period),
              },
              shipping: {
                PENDING: counted(ships("PENDING"), byStatus, period),
                PREPARED: counted(ships("PREPARED"), byStatus, period),
                SHIPPED: counted(ships("SHIPPED"), byStatus, period),
                DELIVERED: counted(ships("DELIVERED"), byStatus, period),
              },
              paidOrders: counted(and(paidStatus, recent)),
              toPrepare: counted(paidAnd("PENDING")),
              oldestToPrepare:
                sql<Date | null>`min(${orderTable.paidAt}) filter (where ${paidAnd("PENDING")})`.mapWith(
                  orderTable.paidAt,
                ),
              lastToPrepare:
                sql<Date | null>`max(${arrivedAt}) filter (where ${paidAnd("PENDING")})`.mapWith(
                  orderTable.paidAt,
                ),
              lateToPrepare: counted(paidAnd("PENDING"), sql`${dueAt} < now()`),
              toShip: counted(paidAnd("PREPARED"), not(by("PICKUP"))),
              toPickUp: counted(paidAnd("PREPARED"), by("PICKUP")),
              prepared: {
                HOME: counted(ships("PREPARED"), byStatus, period, by("HOME")),
                PICKUP: counted(
                  ships("PREPARED"),
                  byStatus,
                  period,
                  by("PICKUP"),
                ),
                RELAY: counted(
                  ships("PREPARED"),
                  byStatus,
                  period,
                  by("RELAY"),
                ),
              },
              inTransit: counted(paidAnd("SHIPPED")),
              withdrawals: counted(toRefund),
            })
            .from(orderTable)
            .leftJoin(progress, eq(progress.orderId, orderTable.id))
            .where(searched),
          tx
            .select({
              currency: orderTable.currency,
              recent: summed(recent),
              recentOrders: counted(paidStatus, recent),
              previous: summed(previous),
              previousOrders: counted(paidStatus, previous),
            })
            .from(orderTable)
            .where(
              and(
                searched,
                everPaid,
                gte(createdAt, sinceShopDay(2 * days - 1)),
              ),
            )
            .groupBy(orderTable.currency),
        ]),
      SNAPSHOT,
    );
    const sold = (
      amount: "recent" | "previous",
      orders: "recentOrders" | "previousOrders",
    ) =>
      largestFirst(
        byCurrency.flatMap((sums) =>
          sums[orders] || sums[amount]
            ? [
                {
                  currency: sums.currency,
                  amount: sums[amount],
                  orders: sums[orders],
                },
              ]
            : [],
        ),
      );
    return {
      ...(row as NonNullable<typeof row>),
      revenue: sold("recent", "recentOrders"),
      previousRevenue: sold("previous", "previousOrders"),
    };
  },

  async revenue({
    organizationId,
    period,
  }: OrderModel.revenueQuery & { organizationId: string }) {
    const { createdAt } = orderTable;
    const days = OrderModel.REVENUE_DAYS[period];
    const since = and(everPaid, gte(createdAt, sinceShopDay(2 * days - 1)));
    const rows = await withTenant(
      organizationId,
      (tx) =>
        tx
          .select({
            currency: sql<OrderModel.orderResult["currency"]>`sold.currency`,
            date: sql`day::date::text`.mapWith((day) => new Date(String(day))),
            revenue: sql<number>`coalesce(sum(${keptAmount}), 0)`.mapWith(
              Number,
            ),
            orders: sql<number>`(count(*) filter (where ${paidStatus}))::int`,
          })
          .from(
            sql`generate_series(${shopDay(2 * days - 1)}::timestamp, ${shopToday}::timestamp, interval '1 day') as day
              cross join (${tx
                .select({ currency: storeTable.currency })
                .from(storeTable)
                .union(
                  tx
                    .select({ currency: orderTable.currency })
                    .from(orderTable)
                    .where(everPaid),
                )}) as sold`,
          )
          .leftJoin(
            orderTable,
            and(
              since,
              sql`${orderTable.currency} = sold.currency`,
              sql`(${createdAt} at time zone ${zone})::date = day::date`,
            ),
          )
          .groupBy(sql`sold.currency`, sql`day`)
          .orderBy(sql`sold.currency`, sql`day`),
      SNAPSHOT,
    );
    const byCurrency = Map.groupBy(rows, ({ currency }) => currency);
    return {
      currencies: largestFirst(
        [...byCurrency].map(([currency, daily]) => {
          const shown = daily
            .slice(days)
            .map(({ date, revenue, orders }) => ({ date, revenue, orders }));
          return {
            currency,
            amount: shown.reduce((sum, { revenue }) => sum + revenue, 0),
            days: shown,
            previousRevenue: daily
              .slice(0, days)
              .reduce((sum, { revenue }) => sum + revenue, 0),
          };
        }),
      ).map(({ amount, ...series }) => series),
    };
  },

  async euSales(organizationId: string): Promise<OrderModel.euSales> {
    const paidYear = sql`extract(year from ${orderTable.paidAt} at time zone ${zone})`;
    const thisYear = sql`extract(year from ${shopToday})`;
    const country = sql`${orderTable.shippingAddress} ->> 'country'`;
    const postalCode = sql`${orderTable.shippingAddress} ->> 'postalCode'`;
    const digits = sql`regexp_replace(${postalCode}, '\\D', '', 'g')`;
    const inEu = EU_VAT_AREA.map(
      ([code, { source }]) =>
        sql`(${country} = ${code} and ${code === "GB" ? sql`upper(trim(${postalCode}))` : digits} ~ ${source})`,
    );
    const sold = (year: SQL) =>
      sql`coalesce(sum(round((${orderTable.totalAmount} - ${orderTable.taxAmount})::numeric * ${keptAmount} / nullif(${orderTable.totalAmount}, 0))) filter (where ${paidYear} = ${year}), 0)`.mapWith(
        Number,
      );
    const [sales] = await withTenant(organizationId, (tx) =>
      tx
        .select({
          thisYear: sold(thisYear),
          lastYear: sold(sql`${thisYear} - 1`),
        })
        .from(orderTable)
        .where(
          and(
            everPaid,
            eq(orderTable.currency, "EUR"),
            ne(orderTable.taxScheme, "EXPORT"),
            or(...inEu),
          ),
        ),
    );
    return {
      thisYear: sales?.thisYear ?? 0,
      lastYear: sales?.lastYear ?? 0,
      alertAt: EU_SALES_ALERT,
      limit: EU_SALES_LIMIT,
    };
  },

  async getById({
    id,
    organizationId,
  }: uuidGuard & { organizationId: string }) {
    return (await findOwnOrder(organizationId, { id })) ?? new OrderNotFound();
  },

  async updateStatus({
    id,
    organizationId,
    status: orderStatus,
  }: OrderModel.updateStatusBody & uuidGuard & { organizationId: string }) {
    const current = await findOwnOrder(organizationId, { id });
    if (!current) {
      return new OrderNotFound();
    }
    const refused = transitionError(current.status, orderStatus);
    if (refused) {
      return refused;
    }
    const account = await withTenant(
      organizationId,
      (tx) => orderAccount(tx, id),
      SNAPSHOT,
    );
    if (!account) {
      return new OrderNotFound();
    }
    const payee = {
      organizationId,
      paymentAccountId: account.id,
      stripeAccountId: account.stripeAccountId,
    };
    const disconnected = account.status === "DISCONNECTED";
    if (disconnected && orderStatus !== "CANCELLED") {
      return new PaymentAccountDisconnected();
    }
    if (orderStatus === "CANCELLED") {
      if (!(
        disconnected ||
        (await closeStripeCheckout(current.stripeSessionId, accountOf(payee)))
      )) {
        return new OrderAlreadyPaid();
      }
      await this.cancelPending(
        payee,
        { id, stripeSessionId: current.stripeSessionId },
        { onStripe: !disconnected },
      );
      return (
        (await findOwnOrder(organizationId, { id })) ?? new OrderNotFound()
      );
    }
    const { stripePaymentIntentId } = current;
    if (!stripePaymentIntentId) {
      return new NoPaymentToRefund();
    }
    const refund = await refundStripePayment(
      stripePaymentIntentId,
      accountOf(payee),
    );
    if (refund === "disputed") {
      return new OrderDisputed();
    }
    if (refund === "succeeded") {
      try {
        const order = await this.syncPayment(payee, stripePaymentIntentId);
        return order instanceof Error || order.status === "REFUNDED"
          ? order
          : new RefundPending();
      } catch (error) {
        log.error({ message: "Refunded order not updated yet", id, error });
        return new RefundPending();
      }
    }
    return refund === "pending" || refund === "requires_action"
      ? new RefundPending()
      : new RefundFailed();
  },

  async updateFulfillment({
    id,
    fulfillmentId,
    organizationId,
    step,
  }: OrderModel.fulfillmentParams & {
    organizationId: string;
    step: OrderModel.fulfillmentStep;
  }) {
    const advanced = await withTenant(organizationId, async (tx) => {
      const refused = await advanceFulfillment(tx, { id, fulfillmentId }, step);
      if (refused) {
        return refused;
      }
      return (await find({ id }, tx)) ?? new OrderNotFound();
    });
    if (
      !(advanced instanceof Error) &&
      step.status ===
        (advanced.delivery.method === "PICKUP" ? "PREPARED" : "SHIPPED")
    ) {
      await notifyParcel(organizationId, { id, fulfillmentId });
      return await this.getById({ id, organizationId });
    }
    return advanced;
  },

  async moveFulfillment({
    id,
    fulfillmentId,
    organizationId,
    to,
  }: OrderModel.fulfillmentParams & {
    organizationId: string;
    to: OrderModel.moveBody;
  }) {
    const moved = await withTenant(organizationId, async (tx) => {
      const restocked = await moveParcel(
        tx,
        { id, fulfillmentId },
        to,
        organizationId,
      );
      return restocked instanceof Error
        ? restocked
        : {
            account: await orderAccount(tx, id),
            restocked,
          };
    });
    if (moved instanceof Error) {
      return moved;
    }
    const { account, restocked } = moved;
    await purge(organizationId, restocked);
    if (account) {
      await this.confirm(
        {
          organizationId,
          paymentAccountId: account.id,
          stripeAccountId: account.stripeAccountId,
        },
        id,
      );
    }
    return await this.getById({ id, organizationId });
  },

  async syncPayment(
    payee: Payee,
    stripePaymentIntentId: string,
    readsLeft = PAYMENT_READS,
  ): Promise<OrderModel.orderResult | OrderNotFound> {
    if (readsLeft === 0) {
      throw new Error("The order kept changing while its payment was read");
    }
    const { organizationId } = payee;
    const seen = await withTenant(organizationId, (tx) =>
      readOrderVersion(tx, payee, stripePaymentIntentId),
    );
    if (!seen) {
      return new OrderNotFound();
    }
    const state = await stripePaymentState(
      stripePaymentIntentId,
      accountOf(payee),
    );
    const written = await withTenant(organizationId, (tx) =>
      writePaymentState(tx, payee, seen, state),
    );
    if (!written) {
      return await this.syncPayment(
        payee,
        stripePaymentIntentId,
        readsLeft - 1,
      );
    }
    if (written.closes) {
      refundedOrders.add(1);
    }
    await purge(organizationId, written.restocked);
    return (
      (await findOwnOrder(organizationId, { id: seen.id })) ??
      new OrderNotFound()
    );
  },

  async awaitsPayment(payee: Payee, stripePaymentIntentId: string) {
    const id = await paidOrderId(stripePaymentIntentId, accountOf(payee));
    const order =
      id === undefined
        ? undefined
        : await findOwnOrder(payee.organizationId, { id });
    return (
      order?.status === "PENDING" ||
      order?.stripePaymentIntentId === stripePaymentIntentId
    );
  },
};
