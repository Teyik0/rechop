import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { AnyPgColumn, PgTableExtraConfigValue } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  CODE_PURPOSES,
  IDENTITY_PROVIDERS,
  SESSION_VIAS,
} from "../src/modules/customer-accounts/constants";
import { LEGAL_FORMS, LEGAL_TEXT_KINDS } from "../src/modules/legal/constants";
import type * as LegalModel from "../src/modules/legal/model";
import type { languageCode } from "../src/modules/locales/model";
import { LOCALE_CODE } from "../src/modules/locales/model";
import {
  MAX_EXCEPTION_LABEL,
  MAX_LOCATION_NAME,
} from "../src/modules/locations/constants";
import type * as LocationModel from "../src/modules/locations/model";
import { TAX_SCHEMES } from "../src/modules/orders/constants";
import type { deliveryAddress, orderPickup } from "../src/modules/orders/model";
import { PAYMENT_ACCOUNT_STATUSES } from "../src/modules/payments/constants";
import { CURRENCIES, MAX_PRICE } from "../src/modules/price-lists/constants";
import { DEFAULT_TAX_RATE, TAX_RATES } from "../src/modules/products/constants";
import type { taxRate } from "../src/modules/products/model";
import type { COUNTRIES } from "../src/modules/stores/constants";
import {
  ASSORTMENTS,
  LOOPBACK_IP,
  LOOPBACK_NAME,
  MAX_DELIVERY_DAYS,
  MAX_HOST_LENGTH,
  MAX_STORE_NAME,
  NUMERIC_HOST,
  PREVIEW_MARK,
  RESERVED_HANDLES,
  STORE_HANDLE,
  STORE_HOST,
} from "../src/modules/stores/constants";
import {
  PLAN_NAMES,
  SUBSCRIPTION_STATUSES,
} from "../src/modules/subscriptions/constants";

export const attributeConstraintNames = {
  namePerCategory: "AttributeTranslation_categoryId_locale_name_key",
  valuePerAttribute: "AttributeValueTranslation_attributeId_locale_value_key",
  categoryReference: "Attribute_categoryId_fkey",
  attributeReference: "AttributeValue_attributeId_fkey",
  variantValueReference: "_AttributeValueToProductVariant_A_fkey",
} as const;

const createdAt = () =>
  timestamp({ precision: 3, withTimezone: true })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull();

const updatedAt = () =>
  timestamp({ precision: 3, withTimezone: true })
    .default(sql`CURRENT_TIMESTAMP`)
    .$onUpdate(() => sql`CURRENT_TIMESTAMP`)
    .notNull();

const tenant = () =>
  text()
    .default(sql`nullif(current_setting('app.organization_id', true), '')`)
    .notNull();

const tenantRows = (table: { organizationId: AnyPgColumn }) =>
  pgPolicy("tenant", {
    using: sql`${table.organizationId} = (select current_setting('app.organization_id', true))`,
  });

const organizationReference = (
  table: { organizationId: AnyPgColumn },
  owner: string,
) =>
  foreignKey({
    columns: [table.organizationId],
    foreignColumns: [organizationTable.id],
    name: `${owner}_organizationId_fkey`,
  }).onDelete("restrict");

const regconfig = customType<{ data: string }>({
  dataType: () => "regconfig",
});
const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const localeTable = pgTable(
  "Locale",
  {
    organizationId: tenant(),
    code: text().$type<languageCode>().notNull(),
    searchConfig: regconfig().notNull(),
    enabled: boolean().default(false).notNull(),
    isDefault: boolean().default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.code],
      name: "Locale_pkey",
    }),
    organizationReference(table, "Locale"),
    uniqueIndex("Locale_organizationId_code_searchConfig_key").on(
      table.organizationId,
      table.code,
      table.searchConfig,
    ),
    uniqueIndex("Locale_organizationId_code_enabled_key").on(
      table.organizationId,
      table.code,
      table.enabled,
    ),
    uniqueIndex("Locale_organizationId_isDefault_key")
      .on(table.organizationId)
      .where(sql`${table.isDefault}`),
    check(
      "Locale_default_enabled_check",
      sql`not ${table.isDefault} or ${table.enabled}`,
    ),
    check(
      "Locale_code_check",
      sql`${table.code} ~ ${sql.raw(`'${LOCALE_CODE.source}'`)}`,
    ),
    tenantRows(table),
  ],
);

const localeReference = (
  table: { organizationId: AnyPgColumn; locale: AnyPgColumn },
  owner: string,
) =>
  foreignKey({
    columns: [table.organizationId, table.locale],
    foreignColumns: [localeTable.organizationId, localeTable.code],
    name: `${owner}_locale_fkey`,
  })
    .onUpdate("cascade")
    .onDelete("restrict");

export const productKind = pgEnum("ProductKind", ["SINGLE", "BUNDLE"]);
export const productStatus = pgEnum("ProductStatus", [
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
]);
export const deliveryMethod = pgEnum("DeliveryMethod", ["HOME", "PICKUP"]);
export const taxScheme = pgEnum("TaxScheme", TAX_SCHEMES);
export const customerCodePurpose = pgEnum("CustomerCodePurpose", CODE_PURPOSES);
export const customerSessionVia = pgEnum("CustomerSessionVia", SESSION_VIAS);
export const customerIdentityProvider = pgEnum(
  "CustomerIdentityProvider",
  IDENTITY_PROVIDERS,
);

export const fulfillmentStatus = pgEnum("FulfillmentStatus", [
  "PENDING",
  "PREPARED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
]);
/** What a stock counts, each in a fixed integer base unit: piece, mg, ml, mm, mm². */
export const stockDimension = pgEnum("StockDimension", [
  "COUNT",
  "MASS",
  "VOLUME",
  "LENGTH",
  "AREA",
]);
/** In this order, so that sorting by it lists sold out products first. */
export const stockState = pgEnum("StockState", ["out", "low", "in"]);
export const currency = pgEnum("Currency", CURRENCIES);
export const assortment = pgEnum("Assortment", ASSORTMENTS);
export const memberRole = pgEnum("MemberRole", ["owner", "member"]);
export const paymentAccountStatus = pgEnum(
  "PaymentAccountStatus",
  PAYMENT_ACCOUNT_STATUSES,
);
export const plan = pgEnum("Plan", PLAN_NAMES);
export const subscriptionStatus = pgEnum(
  "SubscriptionStatus",
  SUBSCRIPTION_STATUSES,
);
export const legalForm = pgEnum("LegalForm", LEGAL_FORMS);
export const legalTextKind = pgEnum("LegalTextKind", LEGAL_TEXT_KINDS);
export const orderStatus = pgEnum("OrderStatus", [
  "PENDING",
  "PAID",
  "CANCELLED",
  "REFUNDED",
]);

export const discountKind = pgEnum("DiscountKind", [
  "PERCENT",
  "AMOUNT",
  "FIXED_PRICE",
  "FREE_SHIPPING",
  "BUY_GET",
]);
export const discountScope = pgEnum("DiscountScope", ["ORDER", "ITEMS"]);
export const discountTargetRole = pgEnum("DiscountTargetRole", ["BUY", "GET"]);

export const attributeValueToProductVariantTable = pgTable(
  "_AttributeValueToProductVariant",
  {
    a: uuid("A").notNull(),
    b: uuid("B").notNull(),
    organizationId: tenant(),
  },
  (table) => [
    primaryKey({
      columns: [table.a, table.b],
      name: "_AttributeValueToProductVariant_AB_pkey",
    }),
    foreignKey({
      columns: [table.a, table.organizationId],
      foreignColumns: [
        attributeValueTable.id,
        attributeValueTable.organizationId,
      ],
      name: attributeConstraintNames.variantValueReference,
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [table.b, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.organizationId,
      ],
      name: "_AttributeValueToProductVariant_B_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("_AttributeValueToProductVariant_B_index").using(
      "btree",
      table.b.asc().nullsLast(),
    ),
    tenantRows(table),
  ],
);

export const accountTable = pgTable(
  "account",
  {
    id: text().primaryKey(),
    userId: text().notNull(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    accessTokenExpiresAt: timestamp({ precision: 3, withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ precision: 3, withTimezone: true }),
    scope: text(),
    idToken: text(),
    password: text(),
    createdAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userTable.id],
      name: "account_userId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("account_userId_idx").using("btree", table.userId.asc().nullsLast()),
  ],
);

export const attributeTable = pgTable(
  "Attribute",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    categoryId: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.categoryId, table.organizationId],
      foreignColumns: [categoryTable.id, categoryTable.organizationId],
      name: attributeConstraintNames.categoryReference,
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    uniqueIndex("Attribute_id_categoryId_organizationId_key").on(
      table.id,
      table.categoryId,
      table.organizationId,
    ),
    uniqueIndex("Attribute_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    tenantRows(table),
  ],
);

export const attributeValueTable = pgTable(
  "AttributeValue",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    attributeId: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.attributeId, table.organizationId],
      foreignColumns: [attributeTable.id, attributeTable.organizationId],
      name: attributeConstraintNames.attributeReference,
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    uniqueIndex("AttributeValue_id_attributeId_organizationId_key").on(
      table.id,
      table.attributeId,
      table.organizationId,
    ),
    uniqueIndex("AttributeValue_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    tenantRows(table),
  ],
);

export const categoryTable = pgTable(
  "Category",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    imageId: uuid().notNull(),
    position: integer().notNull(),
    defaultTaxRate: integer()
      .$type<taxRate>()
      .notNull()
      .default(DEFAULT_TAX_RATE),
    version: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      columns: [table.imageId, table.organizationId],
      foreignColumns: [imageTable.id, imageTable.organizationId],
      name: "Category_imageId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    uniqueIndex("Category_imageId_key").using(
      "btree",
      table.imageId.asc().nullsLast(),
    ),
    uniqueIndex("Category_organizationId_id_key").on(
      table.organizationId,
      table.id,
    ),
    check("Category_position_check", sql`${table.position} >= 0`),
    check(
      "Category_defaultTaxRate_check",
      sql`${table.defaultTaxRate} in (${sql.raw(TAX_RATES.join(", "))})`,
    ),
    tenantRows(table),
  ],
);

export const imageTable = pgTable(
  "Image",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    position: integer().notNull(),
    productId: uuid(),
    storeId: uuid(),
    keyThumb: text().notNull(),
    keyMedium: text().notNull(),
    keyLarge: text().notNull(),
    urlThumb: text().notNull(),
    urlMedium: text().notNull(),
    urlLarge: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table): PgTableExtraConfigValue[] => [
    organizationReference(table, "Image"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "Image_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "Image_storeId_fkey",
    }).onDelete("restrict"),
    check(
      "Image_owner_check",
      sql`num_nonnulls(${table.productId}, ${table.storeId}) <= 1`,
    ),
    uniqueIndex("Image_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("Image_id_productId_organizationId_key").on(
      table.id,
      table.productId,
      table.organizationId,
    ),
    uniqueIndex("Image_keyLarge_key").using(
      "btree",
      table.keyLarge.asc().nullsLast(),
    ),
    uniqueIndex("Image_keyMedium_key").using(
      "btree",
      table.keyMedium.asc().nullsLast(),
    ),
    uniqueIndex("Image_keyThumb_key").using(
      "btree",
      table.keyThumb.asc().nullsLast(),
    ),
    index("Image_productId_position_idx").using(
      "btree",
      table.productId.asc().nullsLast(),
      table.position.asc().nullsLast(),
    ),
    index("Image_storeId_position_idx")
      .on(table.storeId, table.position)
      .where(sql`${table.storeId} is not null`),
    tenantRows(table),
  ],
);

export const imageCaptionTable = pgTable(
  "ImageCaption",
  {
    imageId: uuid().notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    caption: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.imageId, table.locale],
      name: "ImageCaption_pkey",
    }),
    foreignKey({
      columns: [table.imageId, table.organizationId],
      foreignColumns: [imageTable.id, imageTable.organizationId],
      name: "ImageCaption_imageId_fkey",
    }).onDelete("cascade"),
    localeReference(table, "ImageCaption"),
    index("ImageCaption_organizationId_locale_idx").on(
      table.organizationId,
      table.locale,
    ),
    tenantRows(table),
  ],
);

export const imageDeletionTable = pgTable(
  "ImageDeletion",
  {
    fileKey: text().primaryKey(),
    notBefore: timestamp({ withTimezone: true }).notNull(),
    attempts: integer().default(0).notNull(),
    leasedUntil: timestamp({ withTimezone: true }),
  },
  (table) => [index("ImageDeletion_notBefore_idx").on(table.notBefore)],
);

export const paymentAccountTable = pgTable(
  "PaymentAccount",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    stripeAccountId: text().notNull(),
    status: paymentAccountStatus().default("ACTION_REQUIRED").notNull(),
    dueBy: timestamp({ precision: 3, withTimezone: true }),
    replacedAt: timestamp({ precision: 3, withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    organizationReference(table, "PaymentAccount"),
    uniqueIndex("PaymentAccount_organizationId_current_key")
      .on(table.organizationId)
      .where(sql`${table.replacedAt} is null`),
    check(
      "PaymentAccount_replaced_check",
      sql`${table.replacedAt} is null or ${table.status} in ('REJECTED', 'DISCONNECTED')`,
    ),
    uniqueIndex("PaymentAccount_stripeAccountId_key").on(table.stripeAccountId),
    uniqueIndex("PaymentAccount_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    tenantRows(table),
  ],
);

export const subscriptionTable = pgTable(
  "Subscription",
  {
    organizationId: tenant(),
    stripeCustomerId: text().notNull(),
    stripeSubscriptionId: text(),
    plan: plan().default("FREE").notNull(),
    status: subscriptionStatus().default("INACTIVE").notNull(),
    periodEnd: timestamp({ precision: 3, withTimezone: true }),
    cancelsAt: timestamp({ precision: 3, withTimezone: true }),
    nextPlan: plan(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId] }),
    organizationReference(table, "Subscription"),
    uniqueIndex("Subscription_stripeCustomerId_key").on(table.stripeCustomerId),
    check(
      "Subscription_paid_check",
      sql`case when ${table.status} = 'INACTIVE' then ${table.plan} = 'FREE' and num_nonnulls(${table.periodEnd}, ${table.cancelsAt}, ${table.nextPlan}) = 0 else ${table.plan} <> 'FREE' and num_nonnulls(${table.periodEnd}, ${table.stripeSubscriptionId}) = 2 end`,
    ),
    tenantRows(table),
  ],
);

export const sellerTable = pgTable(
  "Seller",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    version: integer().notNull(),
    legalName: text().notNull(),
    legalForm: legalForm().notNull(),
    shareCapital: integer(),
    siren: text().notNull(),
    registry: text().notNull(),
    vatExempt: boolean().notNull(),
    vatNumber: text(),
    address: jsonb().$type<LegalModel.address>().notNull(),
    email: text().notNull(),
    phone: text().notNull(),
    publisher: text().notNull(),
    mediator: jsonb().$type<LegalModel.mediator>().notNull(),
    packagingId: text(),
    createdAt: createdAt(),
  },
  (table) => [
    organizationReference(table, "Seller"),
    uniqueIndex("Seller_organizationId_version_key").on(
      table.organizationId,
      table.version,
    ),
    uniqueIndex("Seller_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    check("Seller_version_check", sql`${table.version} > 0`),
    check(
      "Seller_shareCapital_check",
      sql`(${table.legalForm} = 'EI') = (${table.shareCapital} is null)`,
    ),
    check(
      "Seller_vatNumber_check",
      sql`${table.vatExempt} or ${table.vatNumber} is not null`,
    ),
    tenantRows(table),
  ],
);

export const legalTextTable = pgTable(
  "LegalText",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    kind: legalTextKind().notNull(),
    locale: text().$type<languageCode>().notNull(),
    version: integer().notNull(),
    text: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    organizationReference(table, "LegalText"),
    uniqueIndex("LegalText_organizationId_kind_locale_version_key").on(
      table.organizationId,
      table.kind,
      table.locale,
      table.version,
    ),
    uniqueIndex("LegalText_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    check("LegalText_version_check", sql`${table.version} > 0`),
    check(
      "LegalText_locale_check",
      sql`${table.locale} ~ ${sql.raw(`'${LOCALE_CODE.source}'`)}`,
    ),
    tenantRows(table),
  ],
);

export const orderTable = pgTable(
  "Order",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    storeId: uuid().notNull(),
    number: integer().notNull(),
    status: orderStatus().default("PENDING").notNull(),
    customerId: uuid(),
    buyerName: text().notNull(),
    buyerEmail: text().notNull(),
    locale: text().$type<languageCode>().notNull(),
    currency: currency().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    paidAt: timestamp({ precision: 3, withTimezone: true }),
    closedAt: timestamp({ precision: 3, withTimezone: true }),
    stripeSessionId: text().notNull(),
    stripePaymentIntentId: text(),
    delivery: deliveryMethod().default("HOME").notNull(),
    shippingAddress: jsonb().$type<deliveryAddress>(),
    pickup: jsonb().$type<orderPickup>(),
    pickupAt: timestamp({ precision: 3, withTimezone: true }),
    shippingAmount: integer().default(0).notNull(),
    subtotalAmount: integer().notNull(),
    taxScheme: taxScheme().notNull(),
    taxAmount: integer().default(0).notNull(),
    totalAmount: integer().notNull(),
    expiresAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    discountCodeId: uuid(),
    discountCode: text(),
    discountAmount: integer().default(0).notNull(),
    stripeCouponId: text(),
    paymentAccountId: uuid().notNull(),
    applicationFeeAmount: integer().notNull(),
    refundedAmount: integer().default(0).notNull(),
    disputed: boolean().default(false).notNull(),
    lostAmount: integer().default(0).notNull(),
    confirmedEmailAt: timestamp({ precision: 3, withTimezone: true }),
    termsId: uuid(),
    sellerId: uuid(),
    placedBy: text(),
    maxDays: integer(),
    withdrawalUrl: text(),
    guestId: uuid(),
  },
  (table) => [
    foreignKey({
      columns: [table.customerId, table.organizationId],
      foreignColumns: [customerTable.id, customerTable.organizationId],
      name: "Order_customerId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    check(
      "Order_customer_check",
      sql`${table.customerId} is not null or (${table.guestId} is not null and ${table.status} in ('PENDING', 'CANCELLED'))`,
    ),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "Order_storeId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [table.discountCodeId, table.organizationId],
      foreignColumns: [discountCodeTable.id, discountCodeTable.organizationId],
      name: "Order_discountCodeId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [table.paymentAccountId, table.organizationId],
      foreignColumns: [
        paymentAccountTable.id,
        paymentAccountTable.organizationId,
      ],
      name: "Order_paymentAccountId_fkey",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.termsId, table.organizationId],
      foreignColumns: [legalTextTable.id, legalTextTable.organizationId],
      name: "Order_termsId_fkey",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.sellerId, table.organizationId],
      foreignColumns: [sellerTable.id, sellerTable.organizationId],
      name: "Order_sellerId_fkey",
    }).onDelete("restrict"),
    check(
      "Order_seller_check",
      sql`(${table.termsId} is null) = (${table.sellerId} is null)`,
    ),
    check(
      "Order_terms_check",
      sql`(${table.termsId} is null or ${table.delivery} = 'PICKUP') = (${table.maxDays} is null)`,
    ),
    index("Order_paymentAccountId_status_idx").on(
      table.paymentAccountId,
      table.status,
    ),
    check(
      "Order_delivery_check",
      sql`(${table.delivery} = 'PICKUP') = (${table.pickup} is not null) and (${table.delivery} = 'HOME' or ${table.shippingAddress} is null)`,
    ),
    check(
      "Order_pickupAt_check",
      sql`(${table.delivery} = 'PICKUP') = (${table.pickupAt} is not null)`,
    ),
    check(
      "Order_applicationFee_check",
      sql`${table.applicationFeeAmount} between 0 and ${table.totalAmount}`,
    ),
    check(
      "Order_returned_check",
      sql`${table.refundedAmount} >= 0 and ${table.lostAmount} >= 0 and ${table.refundedAmount} + ${table.lostAmount} <= ${table.totalAmount}`,
    ),
    uniqueIndex("Order_storeId_customerId_pending_key")
      .on(table.storeId, table.customerId)
      .where(sql`${table.status} = 'PENDING'`),
    uniqueIndex("Order_guestId_key")
      .on(table.guestId)
      .where(sql`${table.status} <> 'CANCELLED'`),
    index("Order_discountCodeId_idx").on(table.discountCodeId),
    uniqueIndex("Order_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("Order_customerId_discountCodeId_pending_key")
      .on(table.customerId, table.discountCodeId)
      .where(sql`${table.status} = 'PENDING'`),
    check(
      "Order_discount_check",
      sql`${table.discountAmount} between 0 and ${table.subtotalAmount} and (${table.discountCodeId} is null) = (${table.discountCode} is null)`,
    ),
    localeReference(table, "Order"),
    index("Order_organizationId_locale_idx").on(
      table.organizationId,
      table.locale,
    ),
    index("Order_organizationId_createdAt_id_idx").on(
      table.organizationId,
      table.createdAt,
      table.id,
    ),
    index("Order_organizationId_status_idx").on(
      table.organizationId,
      table.status,
    ),
    index("Order_confirmation_unsent_idx")
      .on(table.paidAt)
      .where(
        sql`${table.status} = 'PAID' and ${table.confirmedEmailAt} is null`,
      ),
    uniqueIndex("Order_storeId_number_key").on(table.storeId, table.number),
    check(
      "Order_tax_check",
      sql`${table.taxAmount} between 0 and ${table.totalAmount} and (${table.taxScheme} = 'DOMESTIC' or ${table.taxAmount} = 0)`,
    ),
    check("Order_number_check", sql`${table.number} > 0`),
    uniqueIndex("Order_stripePaymentIntentId_key").using(
      "btree",
      table.stripePaymentIntentId.asc().nullsLast(),
    ),
    uniqueIndex("Order_stripeSessionId_key").using(
      "btree",
      table.stripeSessionId.asc().nullsLast(),
    ),
    index("Order_customerId_createdAt_idx").on(
      table.customerId,
      table.createdAt,
    ),
    index("Order_organizationId_customerId_paid_idx")
      .on(table.organizationId, table.customerId, table.createdAt)
      .where(sql`${table.status} = 'PAID'`),
    index("Order_organizationId_pickupAt_paid_idx")
      .on(table.organizationId, table.pickupAt)
      .where(sql`${table.status} = 'PAID' and ${table.pickupAt} is not null`),
    index("Order_expiresAt_pending_idx")
      .on(table.expiresAt)
      .where(sql`${table.status} = 'PENDING'`),
    tenantRows(table),
  ],
);

export const storeOrderCounterTable = pgTable(
  "StoreOrderCounter",
  {
    storeId: uuid().primaryKey(),
    organizationId: tenant(),
    last: integer().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "StoreOrderCounter_storeId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    check("StoreOrderCounter_last_check", sql`${table.last} > 0`),
    tenantRows(table),
  ],
);

export const orderItemTable = pgTable(
  "OrderItem",
  {
    id: uuid().primaryKey(),
    orderId: uuid().notNull(),
    organizationId: tenant(),
    productId: uuid(),
    productName: text().notNull(),
    variantId: uuid(),
    variantName: text(),
    variantSku: text(),
    unitPrice: integer().notNull(),
    quantity: integer().notNull(),
    totalPrice: bigint({ mode: "number" }).notNull(),
    discountAmount: integer().default(0).notNull(),
    taxRate: integer().$type<taxRate | 0>(),
    parentId: uuid(),
    configKey: text().notNull().default(""),
    allocatedAmount: integer(),
    giftOf: uuid(),
    perishable: boolean().default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table): PgTableExtraConfigValue[] => [
    check(
      "OrderItem_discountAmount_check",
      sql`${table.discountAmount} between 0 and coalesce(${table.allocatedAmount}, ${table.totalPrice})`,
    ),
    check(
      "OrderItem_parent_check",
      sql`(${table.parentId} is null) = (${table.allocatedAmount} is null) and ${table.allocatedAmount} >= 0`,
    ),
    check(
      "OrderItem_taxRate_check",
      sql`${table.taxRate} in (0, ${sql.raw(TAX_RATES.join(", "))})`,
    ),
    uniqueIndex("OrderItem_id_orderId_key").on(table.id, table.orderId),
    uniqueIndex("OrderItem_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    foreignKey({
      columns: [table.parentId, table.orderId],
      foreignColumns: [table.id, table.orderId],
      name: "OrderItem_parentId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("OrderItem_parentId_idx")
      .on(table.parentId)
      .where(sql`${table.parentId} is not null`),
    foreignKey({
      columns: [table.orderId, table.giftOf],
      foreignColumns: [
        orderDiscountTable.orderId,
        orderDiscountTable.discountId,
      ],
      name: "OrderItem_giftOf_fkey",
    })
      .onUpdate("cascade")
      .onDelete("no action"),
    check(
      "OrderItem_gift_check",
      sql`${table.giftOf} is null or (${table.parentId} is null and ${table.discountAmount} > 0)`,
    ),
    foreignKey({
      columns: [table.orderId, table.organizationId],
      foreignColumns: [orderTable.id, orderTable.organizationId],
      name: "OrderItem_orderId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "OrderItem_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("set null"),
    foreignKey({
      columns: [table.variantId, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.organizationId,
      ],
      name: "OrderItem_variantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("set null"),
    index("OrderItem_orderId_idx").using(
      "btree",
      table.orderId.asc().nullsLast(),
    ),
    index("OrderItem_productId_idx").using(
      "btree",
      table.productId.asc().nullsLast(),
    ),
    index("OrderItem_variantId_idx").using(
      "btree",
      table.variantId.asc().nullsLast(),
    ),
    tenantRows(table),
  ],
);

export const productTable = pgTable(
  "Product",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    version: integer().notNull().default(1),
    status: productStatus().default("DRAFT").notNull(),
    kind: productKind().default("SINGLE").notNull(),
    categoryId: uuid(),
    taxRate: integer().$type<taxRate>().default(DEFAULT_TAX_RATE),
    perishable: boolean().default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "Product_kind_category_check",
      sql`(${table.kind} = 'BUNDLE') = (${table.categoryId} is null)`,
    ),
    check(
      "Product_taxRate_check",
      sql`case when ${table.taxRate} is null then ${table.kind} = 'BUNDLE' else ${table.taxRate} in (${sql.raw(TAX_RATES.join(", "))}) end`,
    ),
    organizationReference(table, "Product"),
    uniqueIndex("Product_id_kind_key").on(table.id, table.kind),
    uniqueIndex("Product_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("Product_id_kind_organizationId_key").on(
      table.id,
      table.kind,
      table.organizationId,
    ),
    index("Product_organizationId_id_bundle_idx")
      .on(table.organizationId, table.id)
      .where(sql`${table.kind} = 'BUNDLE'`),
    index("Product_organizationId_id_draft_idx")
      .on(table.organizationId, table.id)
      .where(sql`${table.status} = 'DRAFT'`),
    index("Product_organizationId_id_published_idx")
      .on(table.organizationId, table.id)
      .where(sql`${table.status} = 'PUBLISHED'`),
    index("Product_organizationId_id_archived_idx")
      .on(table.organizationId, table.id)
      .where(sql`${table.status} = 'ARCHIVED'`),
    foreignKey({
      columns: [table.categoryId, table.organizationId],
      foreignColumns: [categoryTable.id, categoryTable.organizationId],
      name: "Product_categoryId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    index("Product_categoryId_organizationId_id_idx").on(
      table.categoryId,
      table.organizationId,
      table.id,
    ),
    index("Product_organizationId_createdAt_id_idx").on(
      table.organizationId,
      table.createdAt,
      table.id,
    ),
    index("Product_organizationId_updatedAt_id_idx").on(
      table.organizationId,
      table.updatedAt,
      table.id,
    ),
    tenantRows(table),
  ],
);

export const productListingTable = pgTable(
  "ProductListing",
  {
    productId: uuid().primaryKey(),
    organizationId: tenant(),
    stockState: stockState().notNull(),
    stockDimension: stockDimension(),
    totalStock: bigint({ mode: "number" }),
    stockCount: integer().notNull(),
    variantCount: integer().notNull(),
    stockRatio: doublePrecision(),
  },
  (table) => [
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "ProductListing_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("ProductListing_organizationId_stockRatio_productId_idx").on(
      table.organizationId,
      table.stockRatio,
      table.productId,
    ),
    index("ProductListing_organizationId_stockRatio_desc_productId_idx").on(
      table.organizationId,
      table.stockRatio.desc().nullsLast(),
      table.productId.desc().nullsFirst(),
    ),
    index("ProductListing_organizationId_stock_productId_idx").on(
      table.organizationId,
      table.stockState,
      table.stockDimension,
      table.totalStock,
      table.productId,
    ),
    index("ProductListing_organizationId_productId_low_idx")
      .on(table.organizationId, table.productId)
      .where(sql`${table.stockState} = 'low'`),
    index("ProductListing_organizationId_productId_out_idx")
      .on(table.organizationId, table.productId)
      .where(sql`${table.stockState} = 'out'`),
    index("ProductListing_organizationId_productId_untracked_idx")
      .on(table.organizationId, table.productId)
      .where(sql`${table.stockCount} = 0`),
    tenantRows(table),
    check(
      "ProductListing_totalStock_check",
      sql`(${table.totalStock} is null) = (${table.stockDimension} is null) and ${table.totalStock} >= 0`,
    ),
  ],
);

export const locationTable = pgTable(
  "Location",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    name: text().notNull(),
    address: jsonb().$type<LocationModel.address>(),
    hours: jsonb().$type<LocationModel.hours>(),
    pickup: jsonb().$type<LocationModel.pickup>(),
    alertEmail: text(),
    alertsFrom: timestamp({ precision: 3, withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    organizationReference(table, "Location"),
    uniqueIndex("Location_organizationId_name_key").on(
      table.organizationId,
      table.name,
    ),
    uniqueIndex("Location_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    index("Location_organizationId_createdAt_id_idx").on(
      table.organizationId,
      table.createdAt,
      table.id,
    ),
    check(
      "Location_name_check",
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(MAX_LOCATION_NAME))}`,
    ),
    check(
      "Location_pickup_check",
      sql`${table.pickup} is null or (${table.address} is not null and ${table.hours} is not null and ${table.pickup} ? 'readyMinutes')`,
    ),
    check(
      "Location_alert_check",
      sql`${table.alertEmail} is null or ${table.alertsFrom} is not null`,
    ),
    tenantRows(table),
  ],
);

export const locationExceptionTable = pgTable(
  "LocationException",
  {
    id: uuid().primaryKey(),
    locationId: uuid().notNull(),
    organizationId: tenant(),
    startsOn: date().notNull(),
    endsOn: date().notNull(),
    label: text(),
    ranges: jsonb().$type<LocationModel.range[]>().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locationTable.id, locationTable.organizationId],
      name: "LocationException_locationId_fkey",
    }).onDelete("cascade"),
    check(
      "LocationException_dates_check",
      sql`${table.startsOn} <= ${table.endsOn}`,
    ),
    check(
      "LocationException_label_check",
      sql`char_length(${table.label}) between 1 and ${sql.raw(String(MAX_EXCEPTION_LABEL))}`,
    ),
    tenantRows(table),
  ],
);

export const stockPoolTable = pgTable(
  "StockPool",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    createdAt: createdAt(),
  },
  (table) => [
    organizationReference(table, "StockPool"),
    uniqueIndex("StockPool_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    tenantRows(table),
  ],
);

export const stockPoolLocationTable = pgTable(
  "StockPoolLocation",
  {
    stockPoolId: uuid().notNull(),
    locationId: uuid().notNull(),
    organizationId: tenant(),
    priority: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.stockPoolId, table.locationId],
      name: "StockPoolLocation_pkey",
    }),
    foreignKey({
      columns: [table.stockPoolId, table.organizationId],
      foreignColumns: [stockPoolTable.id, stockPoolTable.organizationId],
      name: "StockPoolLocation_stockPoolId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locationTable.id, locationTable.organizationId],
      name: "StockPoolLocation_locationId_fkey",
    }).onDelete("cascade"),
    index("StockPoolLocation_locationId_idx").on(table.locationId),
    check("StockPoolLocation_priority_check", sql`${table.priority} >= 0`),
    tenantRows(table),
  ],
);

export const inventoryLevelTable = pgTable(
  "InventoryLevel",
  {
    inventoryId: uuid().notNull(),
    locationId: uuid().notNull(),
    organizationId: tenant(),
    onHand: bigint({ mode: "number" }).default(0).notNull(),
    reserved: bigint({ mode: "number" }).default(0).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.inventoryId, table.locationId],
      name: "InventoryLevel_pkey",
    }),
    foreignKey({
      columns: [table.inventoryId, table.organizationId],
      foreignColumns: [inventoryTable.id, inventoryTable.organizationId],
      name: "InventoryLevel_inventoryId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locationTable.id, locationTable.organizationId],
      name: "InventoryLevel_locationId_fkey",
    }).onDelete("restrict"),
    index("InventoryLevel_locationId_inventoryId_idx").on(
      table.locationId,
      table.inventoryId,
    ),
    check("InventoryLevel_onHand_check", sql`${table.onHand} >= 0`),
    check(
      "InventoryLevel_onHand_max_check",
      sql`${table.onHand} <= 1000000000000`,
    ),
    check(
      "InventoryLevel_reserved_check",
      sql`${table.reserved} between 0 and ${table.onHand}`,
    ),
    tenantRows(table),
  ],
);

export const inventoryTable = pgTable(
  "Inventory",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    productId: uuid(),
    name: text().notNull(),
    dimension: stockDimension().default("COUNT").notNull(),
    onHand: bigint("c_onHand", { mode: "number" }).default(0).notNull(),
    reserved: bigint("c_reserved", { mode: "number" }).default(0).notNull(),
    lowStockAt: bigint({ mode: "number" }).default(0).notNull(),
    minPerUnit: bigint("c_minPerUnit", { mode: "number" }),
    maxPerUnit: bigint("c_maxPerUnit", { mode: "number" }),
    selling: boolean("c_selling").default(false).notNull(),
    urgency: smallint()
      .generatedAlwaysAs(
        (): SQL => sql`case
    when "c_onHand" - "c_reserved" < coalesce("c_minPerUnit", 1) then 0
    when "c_onHand" - "c_reserved" <= "lowStockAt" or "c_onHand" - "c_reserved" < coalesce("c_maxPerUnit", 0) then 1
    else 2 end`,
      )
      .notNull(),
    level: doublePrecision()
      .generatedAlwaysAs(
        (): SQL =>
          sql`("c_onHand" - "c_reserved")::float8 / greatest("lowStockAt", "c_maxPerUnit" - 1, 1)`,
      )
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    organizationReference(table, "Inventory"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "Inventory_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    unique("Inventory_organizationId_productId_name_key")
      .on(table.organizationId, table.productId, table.name)
      .nullsNotDistinct(),
    unique("Inventory_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    unique("Inventory_id_productId_organizationId_key").on(
      table.id,
      table.productId,
      table.organizationId,
    ),
    index("Inventory_organizationId_urgency_name_id_idx").on(
      table.organizationId,
      table.urgency,
      table.name,
      table.id,
    ),
    index("Inventory_organizationId_urgency_level_name_id_idx").on(
      table.organizationId,
      table.urgency,
      table.level,
      table.name,
      table.id,
    ),
    index("Inventory_name_trgm_idx").using(
      "gin",
      table.name.op("gin_trgm_ops"),
    ),
    index("Inventory_organizationId_selling_urgency_name_id_idx").on(
      table.organizationId,
      table.selling,
      table.urgency,
      table.name,
      table.id,
    ),
    check("Inventory_onHand_check", sql`${table.onHand} >= 0`),
    check("Inventory_onHand_max_check", sql`${table.onHand} <= 1000000000000`),
    check(
      "Inventory_reserved_check",
      sql`${table.reserved} between 0 and ${table.onHand}`,
    ),
    check(
      "Inventory_lowStockAt_check",
      sql`${table.lowStockAt} between 0 and 1000000000000`,
    ),
    check(
      "Inventory_perUnit_check",
      sql`(${table.minPerUnit} is null) = (${table.maxPerUnit} is null) and ${table.minPerUnit} <= ${table.maxPerUnit}`,
    ),
    tenantRows(table),
  ],
);

export const productVariantTable = pgTable(
  "ProductVariant",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    productId: uuid().notNull(),
    sku: text(),
    readyStockId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "ProductVariant_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.readyStockId, table.productId, table.organizationId],
      foreignColumns: [
        inventoryTable.id,
        inventoryTable.productId,
        inventoryTable.organizationId,
      ],
      name: "ProductVariant_readyStockId_fkey",
    }),
    unique("ProductVariant_readyStockId_key").on(table.readyStockId),
    index("ProductVariant_productId_idx").on(table.productId, table.id),
    uniqueIndex("ProductVariant_organizationId_sku_key").on(
      table.organizationId,
      table.sku,
    ),
    index("ProductVariant_sku_trgm_idx").using(
      "gin",
      table.sku.op("gin_trgm_ops"),
    ),
    uniqueIndex("ProductVariant_id_productId_key").using(
      "btree",
      table.id.asc().nullsLast(),
      table.productId.asc().nullsLast(),
    ),
    uniqueIndex("ProductVariant_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("ProductVariant_id_productId_organizationId_key").on(
      table.id,
      table.productId,
      table.organizationId,
    ),
    tenantRows(table),
  ],
);

export const variantImageTable = pgTable(
  "VariantImage",
  {
    variantId: uuid().notNull(),
    imageId: uuid().notNull(),
    productId: uuid().notNull(),
    organizationId: tenant(),
    position: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.variantId, table.imageId],
      name: "VariantImage_pkey",
    }),
    foreignKey({
      columns: [table.variantId, table.productId],
      foreignColumns: [productVariantTable.id, productVariantTable.productId],
      name: "VariantImage_variantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.imageId, table.productId, table.organizationId],
      foreignColumns: [
        imageTable.id,
        imageTable.productId,
        imageTable.organizationId,
      ],
      name: "VariantImage_imageId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("VariantImage_variantId_position_idx").on(
      table.variantId,
      table.position,
    ),
    index("VariantImage_imageId_idx").on(table.imageId),
    tenantRows(table),
  ],
);

export const variantInventoryTable = pgTable(
  "VariantInventory",
  {
    variantId: uuid().notNull(),
    inventoryId: uuid().notNull(),
    productId: uuid().notNull(),
    organizationId: tenant(),
    quantityPerUnit: bigint({ mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.variantId, table.inventoryId],
      name: "VariantInventory_pkey",
    }),
    foreignKey({
      columns: [table.variantId, table.productId, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.productId,
        productVariantTable.organizationId,
      ],
      name: "VariantInventory_variantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "VariantInventory_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.inventoryId, table.organizationId],
      foreignColumns: [inventoryTable.id, inventoryTable.organizationId],
      name: "VariantInventory_inventoryId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("no action"),
    index("VariantInventory_inventoryId_quantityPerUnit_idx").on(
      table.inventoryId,
      table.quantityPerUnit,
      table.productId,
    ),
    index("VariantInventory_productId_idx").on(
      table.productId,
      table.variantId,
      table.inventoryId,
      table.quantityPerUnit,
    ),
    check(
      "VariantInventory_quantityPerUnit_check",
      sql`${table.quantityPerUnit} between 1 and 1000000000000`,
    ),
    tenantRows(table),
  ],
);

export const bundleSlotTable = pgTable(
  "BundleSlot",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    bundleVariantId: uuid().notNull(),
    bundleProductId: uuid().notNull(),
    bundleKind: productKind().default("BUNDLE").notNull(),
    quantity: integer().notNull(),
    position: integer().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [
        table.bundleVariantId,
        table.bundleProductId,
        table.organizationId,
      ],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.productId,
        productVariantTable.organizationId,
      ],
      name: "BundleSlot_bundleVariantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.bundleProductId, table.bundleKind, table.organizationId],
      foreignColumns: [
        productTable.id,
        productTable.kind,
        productTable.organizationId,
      ],
      name: "BundleSlot_bundleProductId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    unique("BundleSlot_bundleVariantId_position_key").on(
      table.bundleVariantId,
      table.position,
    ),
    unique("BundleSlot_id_bundleVariantId_organizationId_key").on(
      table.id,
      table.bundleVariantId,
      table.organizationId,
    ),
    unique("BundleSlot_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    index("BundleSlot_bundleProductId_idx").on(table.bundleProductId),
    check("BundleSlot_bundleKind_check", sql`${table.bundleKind} = 'BUNDLE'`),
    check(
      "BundleSlot_quantity_check",
      sql`${table.quantity} between 1 and 100`,
    ),
    check("BundleSlot_position_check", sql`${table.position} >= 0`),
    tenantRows(table),
  ],
);

export const bundleSlotOptionTable = pgTable(
  "BundleSlotOption",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    slotId: uuid().notNull(),
    componentVariantId: uuid(),
    componentProductId: uuid(),
    componentKind: productKind().default("SINGLE").notNull(),
    inventoryId: uuid(),
    collectionId: uuid(),
    picks: boolean().default(false).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.slotId, table.organizationId],
      foreignColumns: [bundleSlotTable.id, bundleSlotTable.organizationId],
      name: "BundleSlotOption_slotId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [
        table.componentVariantId,
        table.componentProductId,
        table.organizationId,
      ],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.productId,
        productVariantTable.organizationId,
      ],
      name: "BundleSlotOption_componentVariantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [
        table.componentProductId,
        table.componentKind,
        table.organizationId,
      ],
      foreignColumns: [
        productTable.id,
        productTable.kind,
        productTable.organizationId,
      ],
      name: "BundleSlotOption_componentProductId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [table.inventoryId, table.organizationId],
      foreignColumns: [inventoryTable.id, inventoryTable.organizationId],
      name: "BundleSlotOption_inventoryId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [table.collectionId, table.organizationId],
      foreignColumns: [collectionTable.id, collectionTable.organizationId],
      name: "BundleSlotOption_collectionId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    check(
      "BundleSlotOption_one_check",
      sql`num_nonnulls(${table.componentVariantId}, ${table.inventoryId}, ${table.collectionId}) = 1 and (${table.componentVariantId} is null) = (${table.componentProductId} is null)`,
    ),
    check(
      "BundleSlotOption_componentKind_check",
      sql`${table.componentKind} = 'SINGLE'`,
    ),
    check(
      "BundleSlotOption_picks_check",
      sql`${table.picks} = (${table.collectionId} is not null)`,
    ),
    unique("BundleSlotOption_key")
      .on(
        table.slotId,
        table.componentVariantId,
        table.inventoryId,
        table.collectionId,
      )
      .nullsNotDistinct(),
    unique("BundleSlotOption_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    unique("BundleSlotOption_id_slotId_picks_organizationId_key").on(
      table.id,
      table.slotId,
      table.picks,
      table.organizationId,
    ),
    unique("BundleSlotOption_id_collectionId_organizationId_key").on(
      table.id,
      table.collectionId,
      table.organizationId,
    ),
    index("BundleSlotOption_collectionId_idx")
      .on(table.collectionId)
      .where(sql`${table.collectionId} is not null`),
    index("BundleSlotOption_componentVariantId_idx")
      .on(table.componentVariantId)
      .where(sql`${table.componentVariantId} is not null`),
    index("BundleSlotOption_inventoryId_idx")
      .on(table.inventoryId)
      .where(sql`${table.inventoryId} is not null`),
    index("BundleSlotOption_componentProductId_idx")
      .on(table.componentProductId)
      .where(sql`${table.componentProductId} is not null`),
    tenantRows(table),
  ],
);

export const fulfillmentTable = pgTable(
  "Fulfillment",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    orderId: uuid().notNull(),
    locationId: uuid().notNull(),
    status: fulfillmentStatus().default("PENDING").notNull(),
    trackingNumber: text(),
    preparedAt: timestamp({ precision: 3, withTimezone: true }),
    shippedAt: timestamp({ precision: 3, withTimezone: true }),
    emailedAt: timestamp({ precision: 3, withTimezone: true }),
    alertedAt: timestamp({ precision: 3, withTimezone: true }),
    deliveredAt: timestamp({ precision: 3, withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.orderId, table.organizationId],
      foreignColumns: [orderTable.id, orderTable.organizationId],
      name: "Fulfillment_orderId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locationTable.id, locationTable.organizationId],
      name: "Fulfillment_locationId_fkey",
    }).onDelete("restrict"),
    uniqueIndex("Fulfillment_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("Fulfillment_orderId_locationId_pending_key")
      .on(table.orderId, table.locationId)
      .where(sql`${table.status} = 'PENDING'`),
    index("Fulfillment_orderId_status_idx").on(table.orderId, table.status),
    index("Fulfillment_shipping_unsent_idx")
      .on(table.shippedAt)
      .where(
        sql`${table.shippedAt} is not null and ${table.emailedAt} is null`,
      ),
    index("Fulfillment_ready_unsent_idx")
      .on(table.preparedAt)
      .where(sql`${table.status} = 'PREPARED' and ${table.emailedAt} is null`),
    index("Fulfillment_unalerted_idx")
      .on(table.organizationId, table.locationId)
      .where(sql`${table.status} = 'PENDING' and ${table.alertedAt} is null`),
    index("Fulfillment_organizationId_locationId_status_orderId_idx").on(
      table.organizationId,
      table.locationId,
      table.status,
      table.orderId,
    ),
    tenantRows(table),
  ],
);

export const orderItemInventoryTable = pgTable(
  "OrderItemInventory",
  {
    id: uuid().primaryKey(),
    orderItemId: uuid().notNull(),
    organizationId: tenant(),
    inventoryId: uuid(),
    fulfillmentId: uuid().notNull(),
    quantity: bigint({ mode: "number" }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.orderItemId, table.organizationId],
      foreignColumns: [orderItemTable.id, orderItemTable.organizationId],
      name: "OrderItemInventory_orderItemId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.fulfillmentId, table.organizationId],
      foreignColumns: [fulfillmentTable.id, fulfillmentTable.organizationId],
      name: "OrderItemInventory_fulfillmentId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.inventoryId, table.organizationId],
      foreignColumns: [inventoryTable.id, inventoryTable.organizationId],
      name: "OrderItemInventory_inventoryId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("set null"),
    unique("OrderItemInventory_orderItemId_inventoryId_fulfillmentId_key").on(
      table.orderItemId,
      table.inventoryId,
      table.fulfillmentId,
    ),
    index("OrderItemInventory_fulfillmentId_idx").on(table.fulfillmentId),
    check("OrderItemInventory_quantity_check", sql`${table.quantity} >= 1`),
    index("OrderItemInventory_inventoryId_idx").using(
      "btree",
      table.inventoryId.asc().nullsLast(),
    ),
    tenantRows(table),
  ],
);

export const sessionTable = pgTable(
  "session",
  {
    id: text().primaryKey(),
    userId: text().notNull(),
    token: text().notNull(),
    expiresAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    impersonatedBy: text(),
    activeOrganizationId: text(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userTable.id],
      name: "session_userId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.activeOrganizationId],
      foreignColumns: [organizationTable.id],
      name: "session_activeOrganizationId_fkey",
    }).onDelete("set null"),
    uniqueIndex("session_token_key").using(
      "btree",
      table.token.asc().nullsLast(),
    ),
    index("session_userId_idx").using("btree", table.userId.asc().nullsLast()),
  ],
);

export const userTable = pgTable(
  "user",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull(),
    emailVerified: boolean().default(false).notNull(),
    image: text(),
    role: text().default("user").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    banned: boolean(),
    banReason: text(),
    banExpires: timestamp({ precision: 3, withTimezone: true }),
    twoFactorEnabled: boolean().default(false).notNull(),
    lastLoginMethod: text(),
    fromDashboard: boolean().default(false).notNull(),
  },
  (table) => [
    uniqueIndex("user_email_key").using("btree", table.email.asc().nullsLast()),
    index("user_email_trgm_idx").using("gin", table.email.op("gin_trgm_ops")),
    index("user_name_trgm_idx").using("gin", table.name.op("gin_trgm_ops")),
  ],
);

export const twoFactorTable = pgTable(
  "twoFactor",
  {
    id: text().primaryKey(),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    verified: boolean().default(true).notNull(),
    failedVerificationCount: integer().default(0).notNull(),
    lockedUntil: timestamp({ precision: 3, withTimezone: true }),
  },
  (table) => [
    index("twoFactor_secret_idx").on(table.secret),
    index("twoFactor_userId_idx").on(table.userId),
  ],
);

export const passkeyTable = pgTable(
  "passkey",
  {
    id: text().primaryKey(),
    name: text(),
    publicKey: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    credentialID: text().notNull(),
    counter: integer().notNull(),
    deviceType: text().notNull(),
    backedUp: boolean().notNull(),
    transports: text(),
    createdAt: timestamp({ precision: 3, withTimezone: true }),
    aaguid: text(),
  },
  (table) => [
    index("passkey_userId_idx").on(table.userId),
    uniqueIndex("passkey_credentialID_key").on(table.credentialID),
  ],
);

export const apikeyTable = pgTable(
  "apikey",
  {
    id: text().primaryKey(),
    configId: text().notNull().default("default"),
    name: text(),
    start: text(),
    referenceId: text()
      .notNull()
      .references(() => organizationTable.id, { onDelete: "cascade" }),
    prefix: text(),
    key: text().notNull(),
    refillInterval: integer(),
    refillAmount: integer(),
    lastRefillAt: timestamp({ precision: 3, withTimezone: true }),
    enabled: boolean().default(true),
    rateLimitEnabled: boolean().default(true),
    rateLimitTimeWindow: integer(),
    rateLimitMax: integer(),
    requestCount: integer().default(0),
    remaining: integer(),
    lastRequest: timestamp({ precision: 3, withTimezone: true }),
    expiresAt: timestamp({ precision: 3, withTimezone: true }),
    createdAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    updatedAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    permissions: text(),
    metadata: text(),
  },
  (table) => [
    index("apikey_configId_idx").on(table.configId),
    index("apikey_referenceId_idx").on(table.referenceId),
    index("apikey_key_idx").on(table.key),
  ],
);

export const organizationTable = pgTable(
  "organization",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    slug: text().notNull(),
    logo: text(),
    metadata: text(),
    createdAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex("organization_slug_key").on(table.slug)],
);

export const memberTable = pgTable(
  "member",
  {
    id: text().primaryKey(),
    organizationId: text()
      .notNull()
      .references(() => organizationTable.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    role: memberRole().default("member").notNull(),
    createdAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    lastActiveAt: timestamp({ precision: 3, withTimezone: true }),
  },
  (table) => [
    uniqueIndex("member_organizationId_userId_key").on(
      table.organizationId,
      table.userId,
    ),
    index("member_userId_idx").on(table.userId),
  ],
);

export const priceListTable = pgTable(
  "PriceList",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    currency: currency().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    organizationReference(table, "PriceList"),
    uniqueIndex("PriceList_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("PriceList_id_currency_key").on(table.id, table.currency),
    tenantRows(table),
  ],
);

export const priceTable = pgTable(
  "Price",
  {
    priceListId: uuid().notNull(),
    variantId: uuid().notNull(),
    organizationId: tenant(),
    amount: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.priceListId, table.variantId],
      name: "Price_pkey",
    }),
    foreignKey({
      columns: [table.priceListId, table.organizationId],
      foreignColumns: [priceListTable.id, priceListTable.organizationId],
      name: "Price_priceListId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.variantId, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.organizationId,
      ],
      name: "Price_variantId_fkey",
    }).onDelete("cascade"),
    index("Price_variantId_idx").on(table.variantId),
    check(
      "Price_amount_check",
      sql`${table.amount} between 0 and ${sql.raw(String(MAX_PRICE))}`,
    ),
    tenantRows(table),
  ],
);

export const bundleOptionPriceTable = pgTable(
  "BundleOptionPrice",
  {
    priceListId: uuid().notNull(),
    optionId: uuid().notNull(),
    organizationId: tenant(),
    amount: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.priceListId, table.optionId],
      name: "BundleOptionPrice_pkey",
    }),
    foreignKey({
      columns: [table.priceListId, table.organizationId],
      foreignColumns: [priceListTable.id, priceListTable.organizationId],
      name: "BundleOptionPrice_priceListId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.optionId, table.organizationId],
      foreignColumns: [
        bundleSlotOptionTable.id,
        bundleSlotOptionTable.organizationId,
      ],
      name: "BundleOptionPrice_optionId_fkey",
    }).onDelete("cascade"),
    index("BundleOptionPrice_optionId_idx").on(table.optionId),
    check(
      "BundleOptionPrice_amount_check",
      sql`${table.amount} between 0 and ${sql.raw(String(MAX_PRICE))}`,
    ),
    tenantRows(table),
  ],
);

export const shelfTable = pgTable(
  "Shelf",
  {
    stockPoolId: uuid().notNull(),
    priceListId: uuid().notNull(),
    organizationId: tenant(),
    ready: boolean().default(false).notNull(),
    filledTo: uuid(),
  },
  (table) => [
    primaryKey({
      columns: [table.stockPoolId, table.priceListId],
      name: "Shelf_pkey",
    }),
    foreignKey({
      columns: [table.stockPoolId, table.organizationId],
      foreignColumns: [stockPoolTable.id, stockPoolTable.organizationId],
      name: "Shelf_stockPoolId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.priceListId, table.organizationId],
      foreignColumns: [priceListTable.id, priceListTable.organizationId],
      name: "Shelf_priceListId_fkey",
    }).onDelete("cascade"),
    index("Shelf_priceListId_idx").on(table.priceListId),
    index("Shelf_organizationId_idx").on(table.organizationId),
    tenantRows(table),
  ],
);

export const storeTable = pgTable(
  "Store",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    handle: text().notNull(),
    name: text().notNull(),
    contactEmail: text(),
    priceListId: uuid().notNull(),
    currency: currency().notNull(),
    assortment: assortment().default("ALL").notNull(),
    stockPoolId: uuid().notNull(),
    version: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizationTable.id],
      name: "Store_organizationId_fkey",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.priceListId, table.organizationId],
      foreignColumns: [priceListTable.id, priceListTable.organizationId],
      name: "Store_priceListId_fkey",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.priceListId, table.currency],
      foreignColumns: [priceListTable.id, priceListTable.currency],
      name: "Store_currency_fkey",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.stockPoolId, table.organizationId],
      foreignColumns: [stockPoolTable.id, stockPoolTable.organizationId],
      name: "Store_stockPoolId_fkey",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.stockPoolId, table.priceListId],
      foreignColumns: [shelfTable.stockPoolId, shelfTable.priceListId],
      name: "Store_shelf_fkey",
    }).onDelete("restrict"),
    index("Store_priceListId_idx").on(table.priceListId),
    index("Store_stockPoolId_idx").on(table.stockPoolId),
    uniqueIndex("Store_handle_key").on(table.handle),
    uniqueIndex("Store_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("Store_id_currency_key").on(table.id, table.currency),
    index("Store_organizationId_idx").on(table.organizationId),
    check(
      "Store_handle_check",
      sql`${table.handle} ~ ${sql.raw(`'${STORE_HANDLE.source}'`)} and ${table.handle} not in (${sql.raw(
        RESERVED_HANDLES.map((handle) => `'${handle}'`).join(", "),
      )}) and position(${sql.raw(`'${PREVIEW_MARK}'`)} in ${table.handle}) = 0`,
    ),
    check(
      "Store_name_check",
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(MAX_STORE_NAME))}`,
    ),
    tenantRows(table),
  ],
);

export const shippingRateTable = pgTable(
  "ShippingRate",
  {
    storeId: uuid().notNull(),
    country: text().$type<(typeof COUNTRIES)[number]>().notNull(),
    organizationId: tenant(),
    currency: currency().notNull(),
    amount: integer().notNull(),
    maxDays: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.storeId, table.country],
      name: "ShippingRate_pkey",
    }),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "ShippingRate_storeId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.storeId, table.currency],
      foreignColumns: [storeTable.id, storeTable.currency],
      name: "ShippingRate_currency_fkey",
    }).onDelete("cascade"),
    check("ShippingRate_country_check", sql`${table.country} ~ '^[A-Z]{2}$'`),
    check(
      "ShippingRate_amount_check",
      sql`${table.amount} between 0 and ${sql.raw(String(MAX_PRICE))}`,
    ),
    check(
      "ShippingRate_maxDays_check",
      sql`${table.maxDays} between 1 and ${sql.raw(String(MAX_DELIVERY_DAYS))}`,
    ),
    tenantRows(table),
  ],
);

export const storeProductTable = pgTable(
  "StoreProduct",
  {
    storeId: uuid().notNull(),
    productId: uuid().notNull(),
    organizationId: tenant(),
  },
  (table) => [
    primaryKey({
      columns: [table.storeId, table.productId],
      name: "StoreProduct_pkey",
    }),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "StoreProduct_storeId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "StoreProduct_productId_fkey",
    }).onDelete("cascade"),
    index("StoreProduct_productId_idx").on(table.productId),
    tenantRows(table),
  ],
);

export const priceListListingTable = pgTable(
  "PriceListListing",
  {
    priceListId: uuid().notNull(),
    productId: uuid().notNull(),
    organizationId: tenant(),
    variantCount: integer().notNull(),
    priceMin: integer().notNull(),
    priceMax: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.priceListId, table.productId],
      name: "PriceListListing_pkey",
    }),
    foreignKey({
      columns: [table.priceListId, table.organizationId],
      foreignColumns: [priceListTable.id, priceListTable.organizationId],
      name: "PriceListListing_priceListId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "PriceListListing_productId_fkey",
    }).onDelete("cascade"),
    index("PriceListListing_productId_idx").on(table.productId),
    index("PriceListListing_priceListId_priceMin_productId_idx").on(
      table.priceListId,
      table.priceMin,
      table.productId,
    ),
    index("PriceListListing_priceListId_priceMax_productId_idx").on(
      table.priceListId,
      table.priceMax,
      table.productId,
    ),
    check(
      "PriceListListing_price_check",
      sql`${table.variantCount} > 0 and ${table.priceMin} <= ${table.priceMax}`,
    ),
    tenantRows(table),
  ],
);

export const shelfListingTable = pgTable(
  "ShelfListing",
  {
    priceListId: uuid().notNull(),
    productId: uuid().notNull(),
    stockPoolId: uuid().notNull(),
    organizationId: tenant(),
    stockState: stockState().notNull(),
    stockDimension: stockDimension(),
    totalStock: bigint({ mode: "number" }),
    stockRatio: doublePrecision(),
  },
  (table) => [
    primaryKey({
      columns: [table.priceListId, table.productId, table.stockPoolId],
      name: "ShelfListing_pkey",
    }),
    foreignKey({
      columns: [table.priceListId, table.productId],
      foreignColumns: [
        priceListListingTable.priceListId,
        priceListListingTable.productId,
      ],
      name: "ShelfListing_productId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.stockPoolId, table.priceListId],
      foreignColumns: [shelfTable.stockPoolId, shelfTable.priceListId],
      name: "ShelfListing_shelf_fkey",
    }).onDelete("cascade"),
    index("ShelfListing_shelf_stock_productId_idx").on(
      table.stockPoolId,
      table.priceListId,
      table.stockState,
      table.stockDimension,
      table.totalStock,
      table.productId,
    ),
    index("ShelfListing_shelf_stockRatio_productId_idx").on(
      table.stockPoolId,
      table.priceListId,
      table.stockRatio,
      table.productId,
    ),
    index("ShelfListing_shelf_stockRatio_desc_productId_idx").on(
      table.stockPoolId,
      table.priceListId,
      table.stockRatio.desc().nullsLast(),
      table.productId.desc().nullsFirst(),
    ),
    index("ShelfListing_shelf_productId_low_idx")
      .on(
        table.stockPoolId,
        table.priceListId,
        table.organizationId,
        table.productId,
      )
      .where(sql`${table.stockState} = 'low'`),
    index("ShelfListing_shelf_productId_out_idx")
      .on(
        table.stockPoolId,
        table.priceListId,
        table.organizationId,
        table.productId,
      )
      .where(sql`${table.stockState} = 'out'`),
    tenantRows(table),
    check(
      "ShelfListing_totalStock_check",
      sql`(${table.totalStock} is null) = (${table.stockDimension} is null) and ${table.totalStock} >= 0`,
    ),
  ],
);

export const storeLocaleTable = pgTable(
  "StoreLocale",
  {
    storeId: uuid().notNull(),
    locale: text().$type<languageCode>().notNull(),
    organizationId: tenant(),
    isDefault: boolean().default(false).notNull(),
    localeLive: boolean("c_localeLive")
      .generatedAlwaysAs((): SQL => sql`true`)
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.storeId, table.locale],
      name: "StoreLocale_pkey",
    }),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "StoreLocale_storeId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.locale, table.localeLive],
      foreignColumns: [
        localeTable.organizationId,
        localeTable.code,
        localeTable.enabled,
      ],
      name: "StoreLocale_locale_fkey",
    }).onDelete("restrict"),
    uniqueIndex("StoreLocale_storeId_isDefault_key")
      .on(table.storeId)
      .where(sql`${table.isDefault}`),
    tenantRows(table),
  ],
);

export const storeDomainTable = pgTable(
  "StoreDomain",
  {
    host: text().primaryKey(),
    storeId: uuid().notNull(),
    organizationId: tenant(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "StoreDomain_storeId_fkey",
    }).onDelete("restrict"),
    index("StoreDomain_storeId_idx").on(table.storeId),
    check(
      "StoreDomain_host_check",
      sql`${table.host} ~ ${sql.raw(`'${STORE_HOST.source}'`)} and char_length(${table.host}) <= ${sql.raw(String(MAX_HOST_LENGTH))}`,
    ),
    check(
      "StoreDomain_host_canonical",
      sql`${table.host} !~ ${sql.raw(`'^${LOOPBACK_NAME}:80$'`)} and (${table.host} !~ ':443$' or ${table.host} ~ ${sql.raw(`'^${LOOPBACK_NAME}:'`)}) and (${table.host} !~ ${sql.raw(`'${NUMERIC_HOST}'`)} or ${table.host} ~ ${sql.raw(`'${LOOPBACK_IP}'`)})`,
    ),
    tenantRows(table),
  ],
);

export const storeSiteTable = pgTable(
  "StoreSite",
  {
    storeId: uuid().notNull(),
    host: text().notNull(),
    organizationId: tenant(),
    verifiedAt: timestamp({ precision: 3, withTimezone: true }),
    checkedAt: timestamp({ precision: 3, withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.storeId, table.host],
      name: "StoreSite_pkey",
    }),
    check(
      "StoreSite_checked_check",
      sql`(${table.verifiedAt} is null) = (${table.checkedAt} is null)`,
    ),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "StoreSite_storeId_fkey",
    }).onDelete("cascade"),
    uniqueIndex("StoreSite_host_key")
      .on(table.host)
      .where(sql`${table.verifiedAt} is not null`),
    check(
      "StoreSite_host_check",
      sql`${table.host} ~ ${sql.raw(`'${STORE_HOST.source}'`)} and char_length(${table.host}) <= ${sql.raw(String(MAX_HOST_LENGTH))}`,
    ),
    tenantRows(table),
  ],
);

export const invitationTable = pgTable(
  "invitation",
  {
    id: text().primaryKey(),
    organizationId: text()
      .notNull()
      .references(() => organizationTable.id, { onDelete: "cascade" }),
    email: text().notNull(),
    role: memberRole().notNull(),
    status: text().default("pending").notNull(),
    expiresAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    createdAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    inviterId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    fromPlatform: boolean().default(false).notNull(),
  },
  (table) => [
    index("invitation_organizationId_idx").on(table.organizationId),
    index("invitation_email_idx").on(table.email),
    uniqueIndex("invitation_pending_key")
      .on(table.organizationId, table.email)
      .where(sql`${table.status} = 'pending'`),
  ],
);

export const verificationTable = pgTable(
  "verification",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
    createdAt: timestamp({ precision: 3, withTimezone: true }),
    updatedAt: timestamp({ precision: 3, withTimezone: true }).$onUpdate(
      () => sql`CURRENT_TIMESTAMP`,
    ),
  },
  (table) => [
    index("verification_identifier_idx").using(
      "btree",
      table.identifier.asc().nullsLast(),
    ),
  ],
);

export const verificationTokenTable = pgTable(
  "VerificationToken",
  {
    identifier: text().notNull(),
    token: text().notNull(),
    expires: timestamp({ precision: 3, withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("VerificationToken_identifier_token_key").using(
      "btree",
      table.identifier.asc().nullsLast(),
      table.token.asc().nullsLast(),
    ),
    uniqueIndex("VerificationToken_token_key").using(
      "btree",
      table.token.asc().nullsLast(),
    ),
  ],
);

export const collectionTable = pgTable(
  "Collection",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    handle: text().notNull(),
    version: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    organizationReference(table, "Collection"),
    uniqueIndex("Collection_organizationId_handle_key").on(
      table.organizationId,
      table.handle,
    ),
    uniqueIndex("Collection_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    tenantRows(table),
  ],
);

export const collectionProductTable = pgTable(
  "CollectionProduct",
  {
    collectionId: uuid().notNull(),
    productId: uuid().notNull(),
    organizationId: tenant(),
    position: integer().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.productId] }),
    foreignKey({
      columns: [table.collectionId, table.organizationId],
      foreignColumns: [collectionTable.id, collectionTable.organizationId],
      name: "CollectionProduct_collectionId_Collection_id_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "CollectionProduct_productId_Product_id_fkey",
    }).onDelete("cascade"),
    uniqueIndex("CollectionProduct_collectionId_position_key").on(
      table.collectionId,
      table.position,
    ),
    uniqueIndex(
      "CollectionProduct_collectionId_productId_organizationId_key",
    ).on(table.collectionId, table.productId, table.organizationId),
    index("CollectionProduct_productId_idx").on(table.productId),
    tenantRows(table),
  ],
);

export const discountTable = pgTable(
  "Discount",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    kind: discountKind().notNull(),
    percent: integer(),
    appliesTo: discountScope().notNull(),
    automatic: boolean().default(false).notNull(),
    combinable: boolean().default(false).notNull(),
    minQuantity: integer().default(1).notNull(),
    getQuantity: integer(),
    gift: boolean().default(false).notNull(),
    oncePerCustomer: boolean().default(false).notNull(),
    active: boolean().default(true).notNull(),
    startsAt: timestamp({ precision: 3, withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    endsAt: timestamp({ precision: 3, withTimezone: true }),
    version: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "Discount_percent_check",
      sql`case when ${table.kind} in ('PERCENT', 'BUY_GET') then coalesce(${table.percent} between 1 and 100, false) else ${table.percent} is null end`,
    ),
    check(
      "Discount_getQuantity_check",
      sql`case ${table.kind} when 'BUY_GET' then coalesce(${table.getQuantity} between 1 and 100, false) else ${table.getQuantity} is null end`,
    ),
    check(
      "Discount_gift_check",
      sql`not ${table.gift} or (${table.kind} = 'BUY_GET' and ${table.percent} = 100)`,
    ),
    check(
      "Discount_fixedPrice_check",
      sql`${table.kind} <> 'FIXED_PRICE' or (${table.appliesTo} = 'ITEMS' and ${table.minQuantity} >= 2)`,
    ),
    check(
      "Discount_minQuantity_check",
      sql`${table.minQuantity} between 1 and 100`,
    ),
    organizationReference(table, "Discount"),
    unique("Discount_id_automatic_organizationId_key").on(
      table.id,
      table.automatic,
      table.organizationId,
    ),
    unique("Discount_id_organizationId_key").on(table.id, table.organizationId),
    index("Discount_automatic_idx")
      .on(table.organizationId, table.id)
      .where(sql`${table.automatic} and ${table.active}`),
    check("Discount_period_check", sql`${table.endsAt} > ${table.startsAt}`),
    index("Discount_organizationId_createdAt_id_idx").on(
      table.organizationId,
      table.createdAt,
      table.id,
    ),
    tenantRows(table),
  ],
);

export const discountAmountTable = pgTable(
  "DiscountAmount",
  {
    discountId: uuid().notNull(),
    currency: currency().notNull(),
    organizationId: tenant(),
    value: integer(),
    minSubtotal: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.discountId, table.currency],
      name: "DiscountAmount_pkey",
    }),
    foreignKey({
      columns: [table.discountId, table.organizationId],
      foreignColumns: [discountTable.id, discountTable.organizationId],
      name: "DiscountAmount_discountId_fkey",
    }).onDelete("cascade"),
    check("DiscountAmount_value_check", sql`${table.value} > 0`),
    check("DiscountAmount_minSubtotal_check", sql`${table.minSubtotal} >= 0`),
    tenantRows(table),
  ],
);

export const discountStoreTable = pgTable(
  "DiscountStore",
  {
    discountId: uuid().notNull(),
    storeId: uuid().notNull(),
    organizationId: tenant(),
  },
  (table) => [
    primaryKey({
      columns: [table.discountId, table.storeId],
      name: "DiscountStore_pkey",
    }),
    foreignKey({
      columns: [table.discountId, table.organizationId],
      foreignColumns: [discountTable.id, discountTable.organizationId],
      name: "DiscountStore_discountId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "DiscountStore_storeId_fkey",
    }).onDelete("restrict"),
    index("DiscountStore_storeId_idx").on(table.storeId),
    tenantRows(table),
  ],
);

const discountTargetReference = (
  table: { organizationId: AnyPgColumn },
  column: AnyPgColumn,
  target: { id: AnyPgColumn; organizationId: AnyPgColumn },
) =>
  foreignKey({
    columns: [column, table.organizationId],
    foreignColumns: [target.id, target.organizationId],
    name: `DiscountTarget_${column.name}_fkey`,
  }).onDelete("cascade");

export const discountTargetTable = pgTable(
  "DiscountTarget",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    discountId: uuid().notNull(),
    role: discountTargetRole().default("BUY").notNull(),
    productId: uuid(),
    variantId: uuid(),
    categoryId: uuid(),
    collectionId: uuid(),
    inventoryId: uuid(),
  },
  (table) => [
    discountTargetReference(table, table.discountId, discountTable),
    discountTargetReference(table, table.productId, productTable),
    discountTargetReference(table, table.variantId, productVariantTable),
    discountTargetReference(table, table.categoryId, categoryTable),
    discountTargetReference(table, table.collectionId, collectionTable),
    discountTargetReference(table, table.inventoryId, inventoryTable),
    tenantRows(table),
    check(
      "DiscountTarget_one_check",
      sql`num_nonnulls(${table.productId}, ${table.variantId}, ${table.categoryId}, ${table.collectionId}, ${table.inventoryId}) = 1`,
    ),
    unique("DiscountTarget_key")
      .on(
        table.discountId,
        table.role,
        table.productId,
        table.variantId,
        table.categoryId,
        table.collectionId,
        table.inventoryId,
      )
      .nullsNotDistinct(),
    ...(
      [
        "productId",
        "variantId",
        "categoryId",
        "collectionId",
        "inventoryId",
      ] as const
    ).map((column) =>
      index(`DiscountTarget_${column}_idx`)
        .on(table[column])
        .where(sql`${table[column]} is not null`),
    ),
  ],
);

export const discountCodeTable = pgTable(
  "DiscountCode",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    code: text().notNull(),
    discountId: uuid().notNull(),
    discountAutomatic: boolean().default(false).notNull(),
    usageLimit: integer(),
    used: integer().default(0).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      columns: [
        table.discountId,
        table.discountAutomatic,
        table.organizationId,
      ],
      foreignColumns: [
        discountTable.id,
        discountTable.automatic,
        discountTable.organizationId,
      ],
      name: "DiscountCode_discountId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    check(
      "DiscountCode_discountAutomatic_check",
      sql`not ${table.discountAutomatic}`,
    ),
    uniqueIndex("DiscountCode_organizationId_code_key").on(
      table.organizationId,
      table.code,
    ),
    uniqueIndex("DiscountCode_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    index("DiscountCode_discountId_idx").on(table.discountId, table.code),
    index("DiscountCode_discountId_id_idx").on(table.discountId, table.id),
    index("DiscountCode_code_trgm_idx").using(
      "gin",
      table.code.op("gin_trgm_ops"),
    ),
    check("DiscountCode_usageLimit_check", sql`${table.usageLimit} >= 1`),
    check(
      "DiscountCode_used_check",
      sql`${table.used} between 0 and coalesce(${table.usageLimit}, ${table.used})`,
    ),
    tenantRows(table),
  ],
);

export const withdrawalTable = pgTable(
  "Withdrawal",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    orderId: uuid().notNull(),
    name: text().notNull(),
    email: text().notNull(),
    locale: text().$type<languageCode>().notNull(),
    receivedAt: createdAt(),
    receiptEmailAt: timestamp({ precision: 3, withTimezone: true }),
    handledAt: timestamp({ precision: 3, withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.orderId, table.organizationId],
      foreignColumns: [orderTable.id, orderTable.organizationId],
      name: "Withdrawal_orderId_fkey",
    }).onDelete("cascade"),
    uniqueIndex("Withdrawal_id_orderId_key").on(table.id, table.orderId),
    index("Withdrawal_orderId_idx").on(table.orderId),
    index("Withdrawal_email_receivedAt_idx").on(table.email, table.receivedAt),
    index("Withdrawal_unhandled_idx")
      .on(table.organizationId)
      .where(sql`${table.handledAt} is null`),
    index("Withdrawal_receipt_unsent_idx")
      .on(table.receivedAt)
      .where(sql`${table.receiptEmailAt} is null`),
    tenantRows(table),
  ],
);

export const withdrawalItemTable = pgTable(
  "WithdrawalItem",
  {
    withdrawalId: uuid().notNull(),
    orderItemId: uuid().notNull(),
    orderId: uuid().notNull(),
    organizationId: tenant(),
    quantity: integer().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.withdrawalId, table.orderItemId],
      name: "WithdrawalItem_pkey",
    }),
    foreignKey({
      columns: [table.withdrawalId, table.orderId],
      foreignColumns: [withdrawalTable.id, withdrawalTable.orderId],
      name: "WithdrawalItem_withdrawalId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.orderItemId, table.orderId],
      foreignColumns: [orderItemTable.id, orderItemTable.orderId],
      name: "WithdrawalItem_orderItemId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.orderId, table.organizationId],
      foreignColumns: [orderTable.id, orderTable.organizationId],
      name: "WithdrawalItem_orderId_fkey",
    }).onDelete("cascade"),
    index("WithdrawalItem_orderItemId_idx").on(table.orderItemId),
    index("WithdrawalItem_orderId_idx").on(table.orderId),
    check("WithdrawalItem_quantity_check", sql`${table.quantity} >= 1`),
    tenantRows(table),
  ],
);

export const rateLimitTable = pgTable(
  "RateLimit",
  {
    key: text().primaryKey(),
    count: integer().notNull(),
    resetAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
  },
  (table) => [
    check("RateLimit_count_check", sql`${table.count} >= 1`),
    index("RateLimit_resetAt_idx").on(table.resetAt),
  ],
);

export const jwksTable = pgTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at", {
    precision: 3,
    withTimezone: true,
  }).notNull(),
  expiresAt: timestamp("expires_at", { precision: 3, withTimezone: true }),
  alg: text("alg"),
  crv: text("crv"),
});

export const oauthClientTable = pgTable(
  "oauth_client",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes")
      .array()
      .default([]),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { precision: 3, withTimezone: true }),
    updatedAt: timestamp("updated_at", { precision: 3, withTimezone: true }),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean(
      "backchannel_logout_session_required",
    ),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (table) => [index("oauthClient_userId_idx").on(table.userId)],
);

export const oauthResourceTable = pgTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean(
    "dpop_bound_access_tokens_required",
  ).default(false),
  disabled: boolean("disabled").default(false),
  createdAt: timestamp("created_at", { precision: 3, withTimezone: true }),
  updatedAt: timestamp("updated_at", { precision: 3, withTimezone: true }),
  policyVersion: integer("policy_version").default(1),
  metadata: jsonb("metadata"),
});

export const oauthClientResourceTable = pgTable(
  "oauth_client_resource",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClientTable.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResourceTable.identifier, { onDelete: "cascade" }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { precision: 3, withTimezone: true }),
  },
  (table) => [
    uniqueIndex("oauthClientResource_clientId_resourceId_uidx").on(
      table.clientId,
      table.resourceId,
    ),
    index("oauthClientResource_clientId_idx").on(table.clientId),
    index("oauthClientResource_resourceId_idx").on(table.resourceId),
  ],
);

export const oauthRefreshTokenTable = pgTable(
  "oauth_refresh_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClientTable.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => sessionTable.id, {
      onDelete: "set null",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: timestamp("expires_at", {
      precision: 3,
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", {
      precision: 3,
      withTimezone: true,
    }).notNull(),
    revoked: timestamp("revoked", { precision: 3, withTimezone: true }),
    rotatedAt: timestamp("rotated_at", { precision: 3, withTimezone: true }),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at", {
      precision: 3,
      withTimezone: true,
    }),
    authTime: timestamp("auth_time", { precision: 3, withTimezone: true }),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("oauthRefreshToken_clientId_idx").on(table.clientId),
    index("oauthRefreshToken_sessionId_idx").on(table.sessionId),
    index("oauthRefreshToken_userId_idx").on(table.userId),
    index("oauthRefreshToken_authorizationCodeId_idx").on(
      table.authorizationCodeId,
    ),
  ],
);

export const oauthAccessTokenTable = pgTable(
  "oauth_access_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClientTable.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => sessionTable.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
    }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: text("refresh_id").references(() => oauthRefreshTokenTable.id, {
      onDelete: "cascade",
    }),
    expiresAt: timestamp("expires_at", {
      precision: 3,
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", {
      precision: 3,
      withTimezone: true,
    }).notNull(),
    revoked: timestamp("revoked", { precision: 3, withTimezone: true }),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("oauthAccessToken_clientId_idx").on(table.clientId),
    index("oauthAccessToken_sessionId_idx").on(table.sessionId),
    index("oauthAccessToken_userId_idx").on(table.userId),
    index("oauthAccessToken_authorizationCodeId_idx").on(
      table.authorizationCodeId,
    ),
    index("oauthAccessToken_refreshId_idx").on(table.refreshId),
  ],
);

export const oauthConsentTable = pgTable(
  "oauth_consent",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClientTable.clientId, { onDelete: "cascade" }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
    }),
    referenceId: text("reference_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    createdAt: timestamp("created_at", {
      precision: 3,
      withTimezone: true,
    }).notNull(),
    updatedAt: timestamp("updated_at", {
      precision: 3,
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    index("oauthConsent_clientId_idx").on(table.clientId),
    index("oauthConsent_userId_idx").on(table.userId),
  ],
);

export const oauthClientAssertionTable = pgTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", {
    precision: 3,
    withTimezone: true,
  }).notNull(),
});

export const productTranslationTable = pgTable(
  "ProductTranslation",
  {
    productId: uuid().notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    searchConfig: regconfig("c_searchConfig").notNull(),
    name: text().notNull(),
    slug: text().notNull(),
    description: text().notNull(),
    searchVector: tsvector().generatedAlwaysAs(
      (): SQL =>
        sql`to_tsvector(${productTranslationTable.searchConfig}, translate(${productTranslationTable.name}, '-.', '  '))`,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.productId, table.locale],
      name: "ProductTranslation_pkey",
    }),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "ProductTranslation_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.locale, table.searchConfig],
      foreignColumns: [
        localeTable.organizationId,
        localeTable.code,
        localeTable.searchConfig,
      ],
      name: "ProductTranslation_locale_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    uniqueIndex("ProductTranslation_organizationId_locale_name_key").on(
      table.organizationId,
      table.locale,
      table.name,
    ),
    uniqueIndex("ProductTranslation_organizationId_locale_slug_key").on(
      table.organizationId,
      table.locale,
      table.slug,
    ),
    index("ProductTranslation_locale_search_idx").using(
      "gin",
      table.locale,
      table.searchVector,
    ),
    index("ProductTranslation_name_trgm_idx").using(
      "gin",
      table.name.op("gin_trgm_ops"),
    ),
    tenantRows(table),
  ],
);

export const productSlugRedirectTable = pgTable(
  "ProductSlugRedirect",
  {
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    slug: text().notNull(),
    productId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.locale, table.slug],
      name: "ProductSlugRedirect_pkey",
    }),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [productTable.id, productTable.organizationId],
      name: "ProductSlugRedirect_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    localeReference(table, "ProductSlugRedirect"),
    index("ProductSlugRedirect_productId_idx").on(table.productId),
    tenantRows(table),
  ],
);

export const bundleVariantTranslationTable = pgTable(
  "BundleVariantTranslation",
  {
    variantId: uuid().notNull(),
    productId: uuid().notNull(),
    organizationId: tenant(),
    bundleKind: productKind().default("BUNDLE").notNull(),
    locale: text().$type<languageCode>().notNull(),
    name: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.variantId, table.locale],
      name: "BundleVariantTranslation_pkey",
    }),
    foreignKey({
      columns: [table.variantId, table.productId, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.productId,
        productVariantTable.organizationId,
      ],
      name: "BundleVariantTranslation_variantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.productId, table.bundleKind, table.organizationId],
      foreignColumns: [
        productTable.id,
        productTable.kind,
        productTable.organizationId,
      ],
      name: "BundleVariantTranslation_productId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    check(
      "BundleVariantTranslation_bundleKind_check",
      sql`${table.bundleKind} = 'BUNDLE'`,
    ),
    localeReference(table, "BundleVariantTranslation"),
    uniqueIndex("BundleVariantTranslation_productId_locale_name_key").on(
      table.productId,
      table.locale,
      table.name,
    ),
    tenantRows(table),
  ],
);

export const categoryTranslationTable = pgTable(
  "CategoryTranslation",
  {
    categoryId: uuid().notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    name: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.categoryId, table.locale],
      name: "CategoryTranslation_pkey",
    }),
    foreignKey({
      columns: [table.categoryId, table.organizationId],
      foreignColumns: [categoryTable.id, categoryTable.organizationId],
      name: "CategoryTranslation_categoryId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    localeReference(table, "CategoryTranslation"),
    uniqueIndex("CategoryTranslation_organizationId_locale_name_key").on(
      table.organizationId,
      table.locale,
      table.name,
    ),
    tenantRows(table),
  ],
);

export const attributeTranslationTable = pgTable(
  "AttributeTranslation",
  {
    attributeId: uuid().notNull(),
    categoryId: uuid("c_categoryId").notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    name: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.attributeId, table.locale],
      name: "AttributeTranslation_pkey",
    }),
    foreignKey({
      columns: [table.attributeId, table.categoryId, table.organizationId],
      foreignColumns: [
        attributeTable.id,
        attributeTable.categoryId,
        attributeTable.organizationId,
      ],
      name: "AttributeTranslation_attributeId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    localeReference(table, "AttributeTranslation"),
    uniqueIndex(attributeConstraintNames.namePerCategory).on(
      table.categoryId,
      table.locale,
      table.name,
    ),
    tenantRows(table),
  ],
);

export const attributeValueTranslationTable = pgTable(
  "AttributeValueTranslation",
  {
    attributeValueId: uuid().notNull(),
    attributeId: uuid("c_attributeId").notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    value: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.attributeValueId, table.locale],
      name: "AttributeValueTranslation_pkey",
    }),
    foreignKey({
      columns: [
        table.attributeValueId,
        table.attributeId,
        table.organizationId,
      ],
      foreignColumns: [
        attributeValueTable.id,
        attributeValueTable.attributeId,
        attributeValueTable.organizationId,
      ],
      name: "AttributeValueTranslation_attributeValueId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    localeReference(table, "AttributeValueTranslation"),
    uniqueIndex(attributeConstraintNames.valuePerAttribute).on(
      table.attributeId,
      table.locale,
      table.value,
    ),
    tenantRows(table),
  ],
);

export const orderDiscountTable = pgTable(
  "OrderDiscount",
  {
    orderId: uuid().notNull(),
    discountId: uuid().notNull(),
    organizationId: tenant(),
    name: text().notNull(),
    amount: integer().notNull(),
    shippingAmount: integer().default(0).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.orderId, table.discountId],
      name: "OrderDiscount_pkey",
    }),
    foreignKey({
      columns: [table.orderId, table.organizationId],
      foreignColumns: [orderTable.id, orderTable.organizationId],
      name: "OrderDiscount_orderId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.discountId, table.organizationId],
      foreignColumns: [discountTable.id, discountTable.organizationId],
      name: "OrderDiscount_discountId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    index("OrderDiscount_discountId_orderId_idx").on(
      table.discountId,
      table.orderId,
    ),
    check(
      "OrderDiscount_amount_check",
      sql`${table.amount} >= 0 and ${table.shippingAmount} >= 0`,
    ),
    tenantRows(table),
  ],
);

export const collectionTranslationTable = pgTable(
  "CollectionTranslation",
  {
    collectionId: uuid().notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    name: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.collectionId, table.locale],
      name: "CollectionTranslation_pkey",
    }),
    foreignKey({
      columns: [table.collectionId, table.organizationId],
      foreignColumns: [collectionTable.id, collectionTable.organizationId],
      name: "CollectionTranslation_collectionId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    localeReference(table, "CollectionTranslation"),
    tenantRows(table),
  ],
);

export const discountTranslationTable = pgTable(
  "DiscountTranslation",
  {
    discountId: uuid().notNull(),
    organizationId: tenant(),
    locale: text().$type<languageCode>().notNull(),
    name: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.discountId, table.locale],
      name: "DiscountTranslation_pkey",
    }),
    foreignKey({
      columns: [table.discountId, table.organizationId],
      foreignColumns: [discountTable.id, discountTable.organizationId],
      name: "DiscountTranslation_discountId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    localeReference(table, "DiscountTranslation"),
    index("DiscountTranslation_name_trgm_idx").using(
      "gin",
      table.name.op("gin_trgm_ops"),
    ),
    tenantRows(table),
  ],
);

export const customerTable = pgTable(
  "Customer",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    userId: text(),
    email: text(),
    name: text(),
    emailVerifiedAt: timestamp({ precision: 3, withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    organizationReference(table, "Customer"),
    check(
      "Customer_guest_check",
      sql`${table.userId} is null or ${table.email} is null`,
    ),
    check(
      "Customer_account_check",
      sql`${table.email} is not null or (${table.name} is null and ${table.emailVerifiedAt} is null)`,
    ),
    uniqueIndex("Customer_email_organizationId_key").on(
      table.email,
      table.organizationId,
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userTable.id],
      name: "Customer_userId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("set null"),
    uniqueIndex("Customer_id_organizationId_key").on(
      table.id,
      table.organizationId,
    ),
    uniqueIndex("Customer_organizationId_userId_key").on(
      table.organizationId,
      table.userId,
    ),
    index("Customer_organizationId_createdAt_id_idx").on(
      table.organizationId,
      table.createdAt,
      table.id,
    ),
    index("Customer_userId_idx").on(table.userId),
    tenantRows(table),
  ],
);

export const customerLoginTable = pgTable(
  "CustomerLogin",
  {
    customerId: uuid().primaryKey(),
    organizationId: tenant(),
    passwordHash: text().notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.customerId, table.organizationId],
      foreignColumns: [customerTable.id, customerTable.organizationId],
      name: "CustomerLogin_customerId_fkey",
    }).onDelete("cascade"),
    tenantRows(table),
  ],
);

export const customerIdentityTable = pgTable(
  "CustomerIdentity",
  {
    customerId: uuid().notNull(),
    organizationId: tenant(),
    provider: customerIdentityProvider().notNull(),
    subject: text().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.customerId, table.provider],
      name: "CustomerIdentity_pkey",
    }),
    foreignKey({
      columns: [table.customerId, table.organizationId],
      foreignColumns: [customerTable.id, customerTable.organizationId],
      name: "CustomerIdentity_customerId_fkey",
    }).onDelete("cascade"),
    uniqueIndex("CustomerIdentity_organizationId_provider_subject_key").on(
      table.organizationId,
      table.provider,
      table.subject,
    ),
    tenantRows(table),
  ],
);

export const customerSessionTable = pgTable(
  "CustomerSession",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    customerId: uuid().notNull(),
    storeId: uuid().notNull(),
    origin: text().notNull(),
    tokenHash: text().notNull(),
    via: customerSessionVia().notNull(),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: createdAt(),
    expiresAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.customerId, table.organizationId],
      foreignColumns: [customerTable.id, customerTable.organizationId],
      name: "CustomerSession_customerId_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "CustomerSession_storeId_fkey",
    }).onDelete("cascade"),
    uniqueIndex("CustomerSession_tokenHash_key").on(table.tokenHash),
    index("CustomerSession_organizationId_customerId_idx").on(
      table.organizationId,
      table.customerId,
    ),
    index("CustomerSession_storeId_idx").on(table.storeId),
    tenantRows(table),
  ],
);

export const customerCodeTable = pgTable(
  "CustomerCode",
  {
    id: uuid().primaryKey(),
    organizationId: tenant(),
    purpose: customerCodePurpose().notNull(),
    email: text().notNull(),
    locale: text().$type<languageCode>().notNull(),
    codeHash: text().notNull(),
    googleSubject: text(),
    attempts: integer().default(0).notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp({ precision: 3, withTimezone: true }).notNull(),
  },
  (table) => [
    organizationReference(table, "CustomerCode"),
    index("CustomerCode_organizationId_email_idx").on(
      table.organizationId,
      table.email,
    ),
    index("CustomerCode_organizationId_expiresAt_idx").on(
      table.organizationId,
      table.expiresAt,
    ),
    tenantRows(table),
  ],
);

export const cartTable = pgTable(
  "Cart",
  {
    storeId: uuid().notNull(),
    customerId: uuid().notNull(),
    organizationId: tenant(),
    discountCodeId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.storeId, table.customerId],
      name: "Cart_pkey",
    }),
    unique("Cart_storeId_customerId_organizationId_key").on(
      table.storeId,
      table.customerId,
      table.organizationId,
    ),
    foreignKey({
      columns: [table.storeId, table.organizationId],
      foreignColumns: [storeTable.id, storeTable.organizationId],
      name: "Cart_storeId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.customerId, table.organizationId],
      foreignColumns: [customerTable.id, customerTable.organizationId],
      name: "Cart_customerId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.discountCodeId, table.organizationId],
      foreignColumns: [discountCodeTable.id, discountCodeTable.organizationId],
      name: "Cart_discountCodeId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("set null"),
    index("Cart_customerId_idx").on(table.customerId),
    index("Cart_discountCodeId_idx").on(table.discountCodeId),
    tenantRows(table),
  ],
);

export const cartItemTable = pgTable(
  "CartItem",
  {
    id: uuid().primaryKey(),
    storeId: uuid().notNull(),
    customerId: uuid().notNull(),
    organizationId: tenant(),
    variantId: uuid().notNull(),
    configKey: text("c_configKey").notNull().default(""),
    quantity: integer().notNull(),
    addedBy: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("CartItem_storeId_customerId_variantId_configKey_key").on(
      table.storeId,
      table.customerId,
      table.variantId,
      table.configKey,
    ),
    unique("CartItem_id_variantId_organizationId_key").on(
      table.id,
      table.variantId,
      table.organizationId,
    ),
    foreignKey({
      columns: [table.storeId, table.customerId, table.organizationId],
      foreignColumns: [
        cartTable.storeId,
        cartTable.customerId,
        cartTable.organizationId,
      ],
      name: "CartItem_cart_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.variantId, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.organizationId,
      ],
      name: "CartItem_variantId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("CartItem_variantId_idx").on(table.variantId),
    check(
      "CartItem_quantity_check",
      sql`${table.quantity} between 1 and 10000`,
    ),
    tenantRows(table),
  ],
);

export const cartItemSelectionTable = pgTable(
  "CartItemSelection",
  {
    cartItemId: uuid().notNull(),
    organizationId: tenant(),
    bundleVariantId: uuid().notNull(),
    slotId: uuid().notNull(),
    optionId: uuid().notNull(),
    picks: boolean().notNull(),
    collectionId: uuid(),
    productId: uuid(),
    productKind: productKind().default("SINGLE").notNull(),
    variantId: uuid(),
    quantity: integer().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.cartItemId, table.bundleVariantId, table.organizationId],
      foreignColumns: [
        cartItemTable.id,
        cartItemTable.variantId,
        cartItemTable.organizationId,
      ],
      name: "CartItemSelection_cartItemId_fkey",
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.slotId, table.bundleVariantId, table.organizationId],
      foreignColumns: [
        bundleSlotTable.id,
        bundleSlotTable.bundleVariantId,
        bundleSlotTable.organizationId,
      ],
      name: "CartItemSelection_slotId_fkey",
    }),
    foreignKey({
      columns: [
        table.optionId,
        table.slotId,
        table.picks,
        table.organizationId,
      ],
      foreignColumns: [
        bundleSlotOptionTable.id,
        bundleSlotOptionTable.slotId,
        bundleSlotOptionTable.picks,
        bundleSlotOptionTable.organizationId,
      ],
      name: "CartItemSelection_optionId_fkey",
    }),
    foreignKey({
      columns: [table.optionId, table.collectionId, table.organizationId],
      foreignColumns: [
        bundleSlotOptionTable.id,
        bundleSlotOptionTable.collectionId,
        bundleSlotOptionTable.organizationId,
      ],
      name: "CartItemSelection_collectionId_fkey",
    }),
    foreignKey({
      columns: [table.variantId, table.productId, table.organizationId],
      foreignColumns: [
        productVariantTable.id,
        productVariantTable.productId,
        productVariantTable.organizationId,
      ],
      name: "CartItemSelection_variantId_fkey",
    }),
    foreignKey({
      columns: [table.productId, table.productKind, table.organizationId],
      foreignColumns: [
        productTable.id,
        productTable.kind,
        productTable.organizationId,
      ],
      name: "CartItemSelection_productId_fkey",
    }),
    foreignKey({
      columns: [table.collectionId, table.productId, table.organizationId],
      foreignColumns: [
        collectionProductTable.collectionId,
        collectionProductTable.productId,
        collectionProductTable.organizationId,
      ],
      name: "CartItemSelection_membership_fkey",
    }),
    tenantRows(table),
    check(
      "CartItemSelection_productKind_check",
      sql`${table.productKind} = 'SINGLE'`,
    ),
    check(
      "CartItemSelection_picks_check",
      sql`num_nonnulls(${table.collectionId}, ${table.productId}, ${table.variantId}) = case when ${table.picks} then 3 else 0 end`,
    ),
    check(
      "CartItemSelection_quantity_check",
      sql`${table.quantity} between 1 and 100`,
    ),
    unique("CartItemSelection_key")
      .on(table.cartItemId, table.optionId, table.variantId)
      .nullsNotDistinct(),
    index("CartItemSelection_optionId_idx").on(table.optionId),
    index("CartItemSelection_slotId_idx").on(table.slotId),
    index("CartItemSelection_bundleVariantId_idx").on(table.bundleVariantId),
    index("CartItemSelection_productId_idx")
      .on(table.productId, table.collectionId)
      .where(sql`${table.productId} is not null`),
    index("CartItemSelection_variantId_idx")
      .on(table.variantId)
      .where(sql`${table.variantId} is not null`),
  ],
);
