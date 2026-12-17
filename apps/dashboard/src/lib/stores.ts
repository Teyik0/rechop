import type * as StoreModel from "@rechop/server/modules/stores/model";
import { createContext, use } from "react";

export type Store = Pick<StoreModel.storeListItem, "currency" | "id" | "name">;

export const StoresContext = createContext<Store[]>([]);

export const useStores = () => use(StoresContext);
