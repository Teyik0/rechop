export const tag = {
  products: (organizationId: string) => `org:${organizationId}:products`,
  categories: (organizationId: string) => `org:${organizationId}:categories`,
  attributes: (organizationId: string) => `org:${organizationId}:attributes`,
  locale: (organizationId: string, code: string) =>
    `org:${organizationId}:locale:${code}`,
  product: (id: string) => `product:${id}`,
  category: (id: string) => `category:${id}`,
  attribute: (id: string) => `attribute:${id}`,
  collection: (id: string) => `collection:${id}`,
  store: (id: string) => `store:${id}`,
  storeLocale: (id: string, code: string) => `store:${id}:locale:${code}`,
  host: (host: string) => `host:${host}`,
};
