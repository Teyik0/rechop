import { HTTPError } from "elysia";

export class InventoryNotFound extends HTTPError.id(
  "INVENTORY_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Stock not found";
}

export class PackVariantNotFound extends HTTPError.id(
  "PACK_VARIANT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Pack variant not found";
}

export class PackNotAssemblable extends HTTPError.id(
  "PACK_NOT_ASSEMBLABLE",
  "Conflict",
) {}

export class AssemblyShort extends HTTPError.id("ASSEMBLY_SHORT", "Conflict") {
  readonly ids: string[];
  readonly available: number;

  constructor(
    short: { inventoryId: string; name: string }[],
    available: number,
  ) {
    super(
      `Only ${available} can be assembled now: ${short.map(({ name }) => name).join(", ")} ${short.length === 1 ? "runs" : "run"} short.`,
    );
    this.ids = short.map(({ inventoryId }) => inventoryId);
    this.available = available;
  }

  override extension() {
    return { ids: this.ids, available: this.available };
  }
}

export class ReadyShort extends HTTPError.id("READY_SHORT", "Conflict") {
  readonly available: number;

  constructor(available: number) {
    super(
      `Only ${available} ready-made ${available === 1 ? "pack" : "packs"} can be taken apart now.`,
    );
    this.available = available;
  }

  override extension() {
    return { available: this.available };
  }
}
