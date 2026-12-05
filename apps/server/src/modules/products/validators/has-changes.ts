import type { References } from "../../shared";
import type * as ProductModel from "../model";

export function hasProductChanges({
  newData,
  currentProduct,
}: {
  newData: {
    translations?: ProductModel.productTranslationEdits;
    requestedStatus?: string;
    categoryId?: string;
    stockOps?: ProductModel.inventoryOperations;
    iOps?: ProductModel.imageOperations;
    vOps?: ProductModel.variantOperations;
    collections?: References;
  };
  currentProduct: ProductModel.productResult;
}): boolean {
  const hasProductFieldsChange =
    hasTranslationChanges(newData.translations, currentProduct.translations) ||
    (newData.requestedStatus !== undefined &&
      newData.requestedStatus !== currentProduct.status) ||
    (newData.categoryId !== undefined &&
      newData.categoryId !== currentProduct.categoryId) ||
    hasCollectionChanges(currentProduct.collectionIds, newData.collections) ||
    hasStockChanges(newData.stockOps, currentProduct.inventories);

  return (
    hasProductFieldsChange ||
    hasImageChanges({
      imagesOps: newData.iOps,
      currentImages: currentProduct.images,
    }) ||
    hasVariantChanges({
      vOps: newData.vOps,
      currentVariants: currentProduct.variants,
    })
  );
}

function hasImageChanges({
  imagesOps,
  currentImages,
}: {
  imagesOps?: ProductModel.imageOperations;
  currentImages: Array<{
    id: string;
    position: number;
  }>;
}): boolean {
  if (imagesOps?.create && imagesOps.create.length > 0) {
    return true;
  }

  if (imagesOps?.delete && imagesOps.delete.length > 0) {
    return true;
  }

  if (imagesOps?.update && imagesOps.update.length > 0) {
    return imagesOps.update.some((imgToUpdate) => {
      const current = currentImages.find(
        (currImg) => currImg.id === imgToUpdate.id,
      );
      // no matching in current and update img then no change
      if (!current) {
        return false;
      }
      return (
        (imgToUpdate.position !== undefined &&
          imgToUpdate.position !== current.position) ||
        imgToUpdate.file !== undefined
      );
    });
  }

  return false;
}

function hasVariantChanges({
  vOps,
  currentVariants,
}: {
  vOps?: ProductModel.variantOperations;
  currentVariants: Array<{
    id: string;
    price: number;
    sku: string | null;
    stock: { inventoryId: string; quantityPerUnit: number }[] | null;
    components: ProductModel.componentLink[] | null;
    currency: string;
    attributeValues: Array<{ id: string }>;
  }>;
}): boolean {
  if (vOps?.create && vOps.create.length > 0) {
    return true;
  }

  if (vOps?.delete && vOps.delete.length > 0) {
    return true;
  }

  if (vOps?.update && vOps.update.length > 0) {
    return vOps.update.some((op) => {
      const current = currentVariants.find((v) => v.id === op.id);
      // no matching in current and update variant then no change
      if (!current) {
        return false;
      }
      return (
        (op.price !== undefined && op.price !== current.price) ||
        (op.sku !== undefined && op.sku !== current.sku) ||
        (op.stock !== undefined &&
          !arraysEqual(linkKeys(op.stock), linkKeys(current.stock))) ||
        (op.components !== undefined &&
          !arraysEqual(
            componentKeys(op.components),
            componentKeys(current.components),
          )) ||
        (op.currency !== undefined && op.currency !== current.currency) ||
        (op.attributeValueIds !== undefined &&
          !arraysEqual(
            op.attributeValueIds,
            current.attributeValues.map((av) => av.id),
          ))
      );
    });
  }

  return false;
}

const linkKeys = (stock: ProductModel.stockLink[] | null) =>
  (stock ?? []).map((link) =>
    "ref" in link ? "new" : `${link.inventoryId}:${link.quantityPerUnit}`,
  );

const componentKeys = (components: ProductModel.componentLink[] | null) =>
  (components ?? []).map(
    ({ variantId, quantity }) => `${variantId}:${quantity}`,
  );

function hasStockChanges(
  stockOps: ProductModel.inventoryOperations | undefined,
  current: { id: string; name: string; lowStockAt: number }[],
): boolean {
  const {
    create = [],
    update = [],
    delete: deleted = [],
    release = [],
  } = stockOps ?? {};
  return (
    create.length > 0 ||
    deleted.length > 0 ||
    release.length > 0 ||
    update.some((op) => {
      const stock = current.find(({ id }) => id === op.id);
      return (
        stock !== undefined &&
        ((op.name !== undefined && op.name !== stock.name) ||
          Boolean(op.adjust) ||
          (op.lowStockAt !== undefined && op.lowStockAt !== stock.lowStockAt))
      );
    })
  );
}

function arraysEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v));
}

function hasTranslationChanges(
  translations: ProductModel.productTranslationEdits | undefined,
  current: ProductModel.productResult["translations"],
) {
  const { create = [], update = [], delete: removed = [] } = translations ?? {};
  return (
    create.length > 0 ||
    removed.length > 0 ||
    update.some(({ locale, name, description }) => {
      const saved = current[locale];
      return (
        !saved ||
        (name ?? saved.name) !== saved.name ||
        (description ?? saved.description) !== saved.description
      );
    })
  );
}

function hasCollectionChanges(
  current: string[],
  { add = [], remove = [] }: References = {},
) {
  return (
    add.some((id) => !current.includes(id)) ||
    remove.some((id) => current.includes(id))
  );
}
