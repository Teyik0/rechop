import { accountRouter } from "@rechop/server/modules/account";
import { addressRouter } from "@rechop/server/modules/addresses";
import { cartRouter } from "@rechop/server/modules/carts";
import { categoryRouter } from "@rechop/server/modules/categories";
import { collectionRouter } from "@rechop/server/modules/collections";
import { customerAccountRouter } from "@rechop/server/modules/customer-accounts";
import { customerRouter } from "@rechop/server/modules/customers";
import { discountRouter } from "@rechop/server/modules/discounts";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { legalRouter } from "@rechop/server/modules/legal";
import { localeRouter } from "@rechop/server/modules/locales";
import { locationRouter } from "@rechop/server/modules/locations";
import { ordersRouter, storeOrdersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { paymentRouter } from "@rechop/server/modules/payments";
import { platformRouter } from "@rechop/server/modules/platform";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { subscriptionRouter } from "@rechop/server/modules/subscriptions";
import { withdrawalRouter } from "@rechop/server/modules/withdrawals";
import { Elysia } from "elysia";

export const api = new Elysia({
  name: "api",
  normalize: false,
  allowUnsafeValidationDetails: true,
})
  .use(localeRouter)
  .use(categoryRouter)
  .use(collectionRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(discountRouter)
  .use(ordersRouter)
  .use(storeOrdersRouter)
  .use(withdrawalRouter)
  .use(customerRouter)
  .use(accountRouter)
  .use(customerAccountRouter)
  .use(addressRouter)
  .use(organizationRouter)
  .use(paymentRouter)
  .use(subscriptionRouter)
  .use(legalRouter)
  .use(locationRouter)
  .use(storeRouter)
  .use(cartRouter)
  .use(platformRouter);
