import type { Body, Data, Messages, Problem } from "@rechop/sdk/admin";
import { createRechopAdmin, messageOf, rechopSignIn } from "@rechop/sdk/admin";

const admin = createRechopAdmin({ accessToken: "token" });

export const priced = async (
  dish: Data<"product">,
  storeId: string,
  amount: number,
): Promise<number | string> => {
  const body: Body<"productUpdate"> = {
    variants: {
      update: dish.variants.map(({ id }) => ({
        id,
        prices: { update: [{ storeId, amount }] },
      })),
    },
  };
  const { data, error } = await admin.products.update(
    dish.id,
    dish.version,
    body,
  );
  if (data) {
    return data.version;
  }
  if (error.status === 409 && error.code === "VERSION_CONFLICT") {
    return messageOf(error, "fr");
  }
  if (error.status === 422 && error.code === "PATCH_REJECTED") {
    return error.details.problems
      .map((problem) => messageOf(problem, "fr"))
      .join("\n");
  }
  if (error.status === 503 && error.code === "SITE_SIGN_IN_UNAVAILABLE") {
    return error.detail;
  }
  // @ts-expect-error a code this route never answers
  if (error.status === 409 && error.code === "CATEGORY_IN_USE") {
    return "";
  }
  return messageOf(error, "en");
};

export const photographed = async (
  store: Data<"store">,
  file: File,
): Promise<Date | undefined> => {
  const { data } = await admin.stores.update(store.id, store.version, {
    gallery: { create: [{ file, position: store.gallery.length }] },
  });
  return data?.updatedAt;
};

export const renamed = (store: Data<"store">) =>
  admin.stores.update(store.id, store.version, {
    gallery: {},
    // @ts-expect-error a connected site changes the gallery of a store alone
    name: "Autre nom",
  });

// @ts-expect-error the catalog reads in one language
export const unspoken = () => admin.products.list({ take: 5 });

// @ts-expect-error a change needs the version read before it
export const unread = () => admin.products.update("id", { status: "DRAFT" });

export const wider = () =>
  rechopSignIn({
    clientId: "",
    clientSecret: "",
    redirectUri: "",
    // @ts-expect-error orders stay closed to a connected site
    scopes: ["orders:read"],
  });

// @ts-expect-error every code needs a phrase
export const partial: Messages = { VERSION_CONFLICT: "Relisez." };

export const refusal = (error: Problem): string => messageOf(error, "fr");
