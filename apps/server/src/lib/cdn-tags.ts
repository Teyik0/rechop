export const tag = {
  products: "products",
  categories: "categories",
  attributes: "attributes",
  product: (id: string) => `product:${id}`,
  category: (id: string) => `category:${id}`,
  attribute: (id: string) => `attribute:${id}`,
  collection: (id: string) => `collection:${id}`,
  locale: (code: string) => `locale:${code}`,
  store: (id: string) => `store:${id}`,
  storeLocale: (id: string, code: string) => `store:${id}:locale:${code}`,
  host: (host: string) => `host:${host}`,
};
