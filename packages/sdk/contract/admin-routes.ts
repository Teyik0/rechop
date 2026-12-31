import type { Treaty } from "@elysia/eden";
import type { api } from "@rechop/server/api";

import type { Read, Write } from "./route";

type Api = Treaty.Create<typeof api>;
type Category = ReturnType<Api["categories"]>;
type Inventory = ReturnType<Api["inventories"]>;
type Location = ReturnType<Api["locations"]>;
type LocationWrite = Write<Location["patch"]>;
type Place = Omit<LocationWrite["data"], "alertEmail">;
type Product = ReturnType<Api["products"]>;
type Store = ReturnType<Api["stores"]>;
type StoreWrite = Write<Store["patch"]>;

interface GalleryWrite extends Omit<StoreWrite, "body"> {
  body: Required<Pick<StoreWrite["body"], "gallery">>;
}

interface PlaceRead extends Omit<Read<Location["get"]>, "data"> {
  data: Place;
}

interface PlacesRead extends Omit<Read<Api["locations"]["get"]>, "data"> {
  data: Place[];
}

interface HoursWrite extends Omit<LocationWrite, "body" | "data"> {
  body: {
    exceptions?: LocationWrite["body"]["exceptions"];
    hours?: NonNullable<LocationWrite["body"]["hours"]>;
  };
  data: Place;
}

export interface Routes {
  assembly: Read<ReturnType<Api["inventories"]["assembly"]>["get"]>;
  categories: Read<Api["categories"]["get"]>;
  categoriesCount: Read<Api["categories"]["count"]["get"]>;
  category: Read<Category["get"]>;
  categoryCreate: Write<Api["categories"]["post"]>;
  categoryDelete: Read<Category["delete"]>;
  categoryUpdate: Write<Category["patch"]>;
  collection: Read<ReturnType<Api["collections"]>["get"]>;
  collections: Read<Api["collections"]["get"]>;
  components: Read<Api["products"]["components"]["get"]>;
  inventories: Read<Api["inventories"]["get"]>;
  inventoriesFacets: Read<Api["inventories"]["facets"]["get"]>;
  inventory: Read<Inventory["get"]>;
  inventoryLevels: Read<Inventory["levels"]["get"]>;
  inventoryProducts: Read<Inventory["products"]["get"]>;
  locales: Read<Api["locales"]["get"]>;
  location: PlaceRead;
  locations: PlacesRead;
  locationUpdate: HoursWrite;
  picks: Read<ReturnType<Product["picks"]>["get"]>;
  product: Read<Product["get"]>;
  productBySlug: Read<ReturnType<Api["products"]["slug"]>["get"]>;
  productCreate: Write<Api["products"]["post"]>;
  productDelete: Read<Product["delete"]>;
  products: Read<Api["products"]["get"]>;
  productsCount: Read<Api["products"]["count"]["get"]>;
  productsFacets: Read<Api["products"]["facets"]["get"]>;
  productsUpdate: Write<Api["products"]["bulk"]["patch"]>;
  productUpdate: Write<Product["patch"]>;
  store: Read<Store["get"]>;
  stores: Read<Api["stores"]["get"]>;
  storeUpdate: GalleryWrite;
}
