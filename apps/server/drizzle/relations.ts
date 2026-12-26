import { defineRelations } from "drizzle-orm";

import * as schema from "./schema";

const tables = {
  attributeValueToProductVariant: schema.attributeValueToProductVariantTable,
  account: schema.accountTable,
  attribute: schema.attributeTable,
  attributeValue: schema.attributeValueTable,
  category: schema.categoryTable,
  image: schema.imageTable,
  imageCaption: schema.imageCaptionTable,
  order: schema.orderTable,
  paymentAccount: schema.paymentAccountTable,
  subscription: schema.subscriptionTable,
  seller: schema.sellerTable,
  carrierAccount: schema.carrierAccountTable,
  legalText: schema.legalTextTable,
  customer: schema.customerTable,
  orderItem: schema.orderItemTable,
  product: schema.productTable,
  productListing: schema.productListingTable,
  priceListListing: schema.priceListListingTable,
  storeProduct: schema.storeProductTable,
  location: schema.locationTable,
  stockPool: schema.stockPoolTable,
  stockPoolLocation: schema.stockPoolLocationTable,
  inventoryLevel: schema.inventoryLevelTable,
  productVariant: schema.productVariantTable,
  variantImage: schema.variantImageTable,
  price: schema.priceTable,
  bundleOptionPrice: schema.bundleOptionPriceTable,
  store: schema.storeTable,
  shippingRate: schema.shippingRateTable,
  storeSite: schema.storeSiteTable,
  inventory: schema.inventoryTable,
  variantInventory: schema.variantInventoryTable,
  fulfillment: schema.fulfillmentTable,
  withdrawal: schema.withdrawalTable,
  withdrawalItem: schema.withdrawalItemTable,
  orderItemInventory: schema.orderItemInventoryTable,
  orderDiscount: schema.orderDiscountTable,
  apikey: schema.apikeyTable,
  organization: schema.organizationTable,
  member: schema.memberTable,
  invitation: schema.invitationTable,
  passkey: schema.passkeyTable,
  session: schema.sessionTable,
  twoFactor: schema.twoFactorTable,
  user: schema.userTable,
  verification: schema.verificationTable,
  verificationToken: schema.verificationTokenTable,
  jwks: schema.jwksTable,
  oauthClient: schema.oauthClientTable,
  oauthResource: schema.oauthResourceTable,
  oauthClientResource: schema.oauthClientResourceTable,
  oauthRefreshToken: schema.oauthRefreshTokenTable,
  oauthAccessToken: schema.oauthAccessTokenTable,
  oauthConsent: schema.oauthConsentTable,
  oauthClientAssertion: schema.oauthClientAssertionTable,
  collection: schema.collectionTable,
  collectionProduct: schema.collectionProductTable,
  locale: schema.localeTable,
  productTranslation: schema.productTranslationTable,
  productSlugRedirect: schema.productSlugRedirectTable,
  categoryTranslation: schema.categoryTranslationTable,
  attributeTranslation: schema.attributeTranslationTable,
  attributeValueTranslation: schema.attributeValueTranslationTable,
  collectionTranslation: schema.collectionTranslationTable,
  bundleVariantTranslation: schema.bundleVariantTranslationTable,
  bundleSlot: schema.bundleSlotTable,
  bundleSlotOption: schema.bundleSlotOptionTable,
};

export const relations = defineRelations(tables, (r) => ({
  attributeValue: {
    productVariants: r.many.productVariant({
      from: r.attributeValue.id.through(r.attributeValueToProductVariant.a),
      to: r.productVariant.id.through(r.attributeValueToProductVariant.b),
    }),
    attributeValueToProductVariants: r.many.attributeValueToProductVariant(),
    attribute: r.one.attribute({
      from: r.attributeValue.attributeId,
      to: r.attribute.id,
    }),
    translations: r.many.attributeValueTranslation({
      from: r.attributeValue.id,
      to: r.attributeValueTranslation.attributeValueId,
    }),
  },
  productVariant: {
    attributeValues: r.many.attributeValue(),
    attributeValueToProductVariants: r.many.attributeValueToProductVariant(),
    orders: r.many.order(),
    orderItems: r.many.orderItem(),
    product: r.one.product({
      from: r.productVariant.productId,
      to: r.product.id,
    }),
    stock: r.many.variantInventory(),
    images: r.many.variantImage({
      from: r.productVariant.id,
      to: r.variantImage.variantId,
    }),
    readyStock: r.one.inventory({
      from: r.productVariant.readyStockId,
      to: r.inventory.id,
    }),
    names: r.many.bundleVariantTranslation({
      from: r.productVariant.id,
      to: r.bundleVariantTranslation.variantId,
    }),
    slots: r.many.bundleSlot({
      from: r.productVariant.id,
      to: r.bundleSlot.bundleVariantId,
    }),
    holders: r.many.bundleSlotOption({
      from: r.productVariant.id,
      to: r.bundleSlotOption.componentVariantId,
    }),
    prices: r.many.price({
      from: r.productVariant.id,
      to: r.price.variantId,
    }),
  },
  variantImage: {
    image: r.one.image({
      from: r.variantImage.imageId,
      to: r.image.id,
      optional: false,
    }),
  },
  price: {
    stores: r.many.store({
      from: r.price.priceListId,
      to: r.store.priceListId,
    }),
  },
  bundleOptionPrice: {
    stores: r.many.store({
      from: r.bundleOptionPrice.priceListId,
      to: r.store.priceListId,
    }),
  },
  bundleSlot: {
    options: r.many.bundleSlotOption({
      from: r.bundleSlot.id,
      to: r.bundleSlotOption.slotId,
    }),
    bundle: r.one.product({
      from: r.bundleSlot.bundleProductId,
      to: r.product.id,
      optional: false,
    }),
  },
  bundleSlotOption: {
    slot: r.one.bundleSlot({
      from: r.bundleSlotOption.slotId,
      to: r.bundleSlot.id,
      optional: false,
    }),
    variant: r.one.productVariant({
      from: r.bundleSlotOption.componentVariantId,
      to: r.productVariant.id,
    }),
    inventory: r.one.inventory({
      from: r.bundleSlotOption.inventoryId,
      to: r.inventory.id,
    }),
    collection: r.one.collection({
      from: r.bundleSlotOption.collectionId,
      to: r.collection.id,
    }),
    surcharges: r.many.bundleOptionPrice({
      from: r.bundleSlotOption.id,
      to: r.bundleOptionPrice.optionId,
    }),
  },
  variantInventory: {
    variant: r.one.productVariant({
      from: r.variantInventory.variantId,
      to: r.productVariant.id,
      optional: false,
    }),
    inventory: r.one.inventory({
      from: r.variantInventory.inventoryId,
      to: r.inventory.id,
      optional: false,
    }),
  },
  inventory: {
    product: r.one.product({
      from: r.inventory.productId,
      to: r.product.id,
    }),
    links: r.many.variantInventory(),
  },
  attributeValueToProductVariant: {
    attributeValue: r.one.attributeValue({
      from: r.attributeValueToProductVariant.a,
      to: r.attributeValue.id,
    }),
    productVariant: r.one.productVariant({
      from: r.attributeValueToProductVariant.b,
      to: r.productVariant.id,
    }),
  },
  account: {
    user: r.one.user({
      from: r.account.userId,
      to: r.user.id,
    }),
  },
  user: {
    accounts: r.many.account(),
    customers: r.many.customer(),
    sessions: r.many.session(),
    twoFactors: r.many.twoFactor(),
    passkeys: r.many.passkey(),
    members: r.many.member(),
  },
  attribute: {
    category: r.one.category({
      from: r.attribute.categoryId,
      to: r.category.id,
      optional: false,
    }),
    values: r.many.attributeValue(),
    translations: r.many.attributeTranslation({
      from: r.attribute.id,
      to: r.attributeTranslation.attributeId,
    }),
  },
  category: {
    attributes: r.many.attribute(),
    image: r.one.image({
      from: r.category.imageId,
      to: r.image.id,
      optional: false,
    }),
    products: r.many.product(),
    translations: r.many.categoryTranslation({
      from: r.category.id,
      to: r.categoryTranslation.categoryId,
    }),
  },
  image: {
    categories: r.one.category(),
    product: r.one.product({
      from: r.image.productId,
      to: r.product.id,
    }),
    captions: r.many.imageCaption({
      from: r.image.id,
      to: r.imageCaption.imageId,
    }),
  },
  product: {
    images: r.many.image(),
    category: r.one.category({
      from: r.product.categoryId,
      to: r.category.id,
    }),
    variants: r.many.productVariant(),
    inventories: r.many.inventory(),
    collections: r.many.collectionProduct(),
    listing: r.one.productListing({
      from: r.product.id,
      to: r.productListing.productId,
      optional: false,
    }),
    translations: r.many.productTranslation({
      from: r.product.id,
      to: r.productTranslation.productId,
    }),
  },
  customer: {
    user: r.one.user({
      from: r.customer.userId,
      to: r.user.id,
    }),
    orders: r.many.order(),
  },
  order: {
    customer: r.one.customer({
      from: r.order.customerId,
      to: r.customer.id,
    }),
    paymentAccount: r.one.paymentAccount({
      from: r.order.paymentAccountId,
      to: r.paymentAccount.id,
      optional: false,
    }),
    productVariants: r.many.productVariant({
      from: r.order.id.through(r.orderItem.orderId),
      to: r.productVariant.id.through(r.orderItem.variantId),
    }),
    items: r.many.orderItem(),
    fulfillments: r.many.fulfillment(),
    withdrawals: r.many.withdrawal({
      from: r.order.id,
      to: r.withdrawal.orderId,
    }),
    discounts: r.many.orderDiscount({
      from: r.order.id,
      to: r.orderDiscount.orderId,
    }),
  },
  withdrawal: {
    items: r.many.withdrawalItem({
      from: r.withdrawal.id,
      to: r.withdrawalItem.withdrawalId,
    }),
  },
  withdrawalItem: {
    line: r.one.orderItem({
      from: r.withdrawalItem.orderItemId,
      to: r.orderItem.id,
      optional: false,
    }),
  },
  orderItem: {
    order: r.one.order({
      from: r.orderItem.orderId,
      to: r.order.id,
    }),
    productVariant: r.one.productVariant({
      from: r.orderItem.variantId,
      to: r.productVariant.id,
    }),
    stock: r.many.orderItemInventory(),
    children: r.many.orderItem({
      from: r.orderItem.id,
      to: r.orderItem.parentId,
    }),
  },
  orderItemInventory: {
    item: r.one.orderItem({
      from: r.orderItemInventory.orderItemId,
      to: r.orderItem.id,
      optional: false,
    }),
    fulfillment: r.one.fulfillment({
      from: r.orderItemInventory.fulfillmentId,
      to: r.fulfillment.id,
      optional: false,
    }),
  },
  fulfillment: {
    order: r.one.order({
      from: r.fulfillment.orderId,
      to: r.order.id,
      optional: false,
    }),
    location: r.one.location({
      from: r.fulfillment.locationId,
      to: r.location.id,
      optional: false,
    }),
  },
  session: {
    user: r.one.user({
      from: r.session.userId,
      to: r.user.id,
    }),
  },
  organization: {
    members: r.many.member(),
    invitations: r.many.invitation(),
  },
  member: {
    organization: r.one.organization({
      from: r.member.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    user: r.one.user({
      from: r.member.userId,
      to: r.user.id,
      optional: false,
    }),
  },
  invitation: {
    organization: r.one.organization({
      from: r.invitation.organizationId,
      to: r.organization.id,
      optional: false,
    }),
  },
  twoFactor: {
    user: r.one.user({
      from: r.twoFactor.userId,
      to: r.user.id,
    }),
  },
  passkey: {
    user: r.one.user({
      from: r.passkey.userId,
      to: r.user.id,
    }),
  },
  collection: {
    items: r.many.collectionProduct(),
    translations: r.many.collectionTranslation({
      from: r.collection.id,
      to: r.collectionTranslation.collectionId,
    }),
  },
  collectionProduct: {
    collection: r.one.collection({
      from: r.collectionProduct.collectionId,
      to: r.collection.id,
      optional: false,
    }),
    product: r.one.product({
      from: r.collectionProduct.productId,
      to: r.product.id,
      optional: false,
    }),
  },
}));
