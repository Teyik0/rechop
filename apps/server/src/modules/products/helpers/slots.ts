export const isChoiceSlot = (options: readonly object[]) =>
  options.length > 1 ||
  options.some(
    (option) =>
      "collectionId" in option && typeof option.collectionId === "string",
  );
