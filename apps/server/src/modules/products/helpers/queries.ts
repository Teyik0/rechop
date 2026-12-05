import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { and, EmptyFilter, eq, inArray, sql } from "drizzle-orm";

import {
  categoryTable,
  productListingTable,
  productTable,
} from "../../../../drizzle/schema";
import type * as InventoryModel from "../../inventories/model";
import type * as ProductModel from "../model";

type ProductKey = { id: string } | { slug: string };

export const listedProduct = eq(productListingTable.productId, productTable.id);

export const listingFilters = ({
  name,
  status: productStatus,
  categories,
  stock,
}: Pick<ProductModel.getQuery, "name" | "status" | "categories" | "stock">) =>
  and(
    productStatus && eq(productTable.status, productStatus),
    name
      ? sql`${productTable.nameSearch} @@ plainto_tsquery('french', ${name})`
      : undefined,
    categories?.length
      ? inArray(
          productTable.categoryId,
          db
            .select({ id: categoryTable.id })
            .from(categoryTable)
            .where(inArray(categoryTable.name, categories)),
        )
      : undefined,
    stock && eq(productListingTable.stockState, stock),
  );

export async function find(
  {
    status: productStatus,
    ...key
  }: ProductKey & { status?: ProductModel.productStatus },
  tx: Tx | typeof db = db,
) {
  const product = await tx.query.product.findFirst({
    where: { ...key, status: productStatus ?? EmptyFilter },
    columns: { nameSearch: false },
    with: {
      category: {
        columns: { id: true, name: true },
        with: {
          attributes: {
            columns: { id: true, name: true },
            orderBy: { id: "asc" },
            with: {
              values: {
                columns: { id: true, value: true },
                orderBy: { id: "asc" },
              },
            },
          },
        },
      },
      images: { columns: { productId: false }, orderBy: { position: "asc" } },
      variants: {
        columns: {
          id: true,
          sku: true,
          price: true,
          currency: true,
        },
        orderBy: { id: "asc" },
        with: {
          stock: {
            columns: { inventoryId: true, quantityPerUnit: true },
            orderBy: { inventoryId: "asc" },
            with: {
              inventory: {
                columns: {
                  id: true,
                  productId: true,
                  name: true,
                  dimension: true,
                  onHand: true,
                  reserved: true,
                  lowStockAt: true,
                },
                with: { product: { columns: { name: true } } },
              },
            },
          },
          attributeValues: {
            columns: { id: true, value: true, attributeId: true },
            orderBy: { id: "asc" },
          },
        },
      },
      collections: {
        columns: { collectionId: true },
        orderBy: { collectionId: "asc" },
      },
      listing: { columns: { productId: false, stockRatio: false } },
    },
  });
  if (!product) {
    return;
  }
  const { collections, listing, ...columns } = product;
  const inventories = new Map(
    product.variants.flatMap(({ stock }) =>
      stock.map(
        ({ inventory: { product: owner, onHand, reserved, ...inventory } }) =>
          [
            inventory.id,
            {
              ...inventory,
              quantity: onHand - reserved,
              reserved,
              productName: owner?.name ?? null,
            },
          ] as const,
      ),
    ),
  );
  return {
    ...columns,
    ...listing,
    collectionIds: collections.map((c) => c.collectionId),
    inventories: [...inventories.values()].toSorted((a, b) =>
      a.id.localeCompare(b.id),
    ),
    variants: product.variants.map(({ stock, ...variant }) => {
      const drawn = stock.map(({ quantityPerUnit, inventory }) => ({
        quantityPerUnit,
        productId: inventory.productId,
        quantity: inventory.onHand - inventory.reserved,
        lowStockAt: inventory.lowStockAt,
      }));
      const units = drawn.length
        ? Math.min(
            ...drawn.map(({ quantityPerUnit, quantity }) =>
              Math.floor(quantity / quantityPerUnit),
            ),
          )
        : null;
      return {
        ...variant,
        stock: stock.length
          ? stock.map(({ inventoryId, quantityPerUnit }) => ({
              inventoryId,
              quantityPerUnit,
            }))
          : null,
        available: units,
        stockState: variantState(
          units,
          drawn.some(
            ({ productId, quantity, lowStockAt }) =>
              productId === product.id && quantity <= lowStockAt,
          ),
        ),
      };
    }),
  };
}

const variantState = (
  units: number | null,
  low: boolean,
): InventoryModel.stockState => {
  if (units === 0) {
    return "out";
  }
  return low ? "low" : "in";
};
