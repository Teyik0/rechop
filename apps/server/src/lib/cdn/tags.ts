export const tag = {
  products: (organizationId: string) => `org:${organizationId}:products`,
  categories: (organizationId: string) => `org:${organizationId}:categories`,
  locale: (organizationId: string, code: string) =>
    `org:${organizationId}:locale:${code}`,
  product: (id: string) => `product:${id}`,
  category: (id: string) => `category:${id}`,
  collection: (id: string) => `collection:${id}`,
  discounts: (organizationId: string) => `org:${organizationId}:discounts`,
  seller: (organizationId: string) => `org:${organizationId}:seller`,
  store: (id: string) => `store:${id}`,
  storeLocale: (id: string, code: string) => `store:${id}:locale:${code}`,
  host: (host: string) => `host:${host}`,
};
