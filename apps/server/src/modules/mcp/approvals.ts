const RISKY = /^(?:delete|remove|verify)_|discount/u;
const REMOVALS = new Set(["delete", "remove"]);
const LISTS_REPLACED_WHOLE = new Set([
  "attributeValueIds",
  "locations",
  "productIds",
  "slots",
  "stock",
]);
const EMPTYING_A_STORE = ["assortment", "currency", "prices"];
const RECEIVES_MAIL = ["alertEmail", "contactEmail"];
const REPLACED_PHOTO = "url";
const JSON_TEXT = /^\s*(?:[[{]|null\s*$)/u;

export const parsedAsFormField = (value: unknown): unknown => {
  if (!(typeof value === "string" && JSON_TEXT.test(value))) {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const fieldsOf = (value: unknown) => {
  const sent = parsedAsFormField(value);
  return typeof sent === "object" && sent !== null ? Object.entries(sent) : [];
};

const namesSomething = (value: unknown) =>
  fieldsOf(value).length > 0 ||
  !["object", "undefined"].includes(typeof parsedAsFormField(value));

const erases = (value: unknown, updating: boolean): boolean =>
  (updating && parsedAsFormField(value) === null) ||
  fieldsOf(value).some(
    ([key, child]) =>
      (REMOVALS.has(key) && namesSomething(child)) ||
      (updating && (LISTS_REPLACED_WHOLE.has(key) || key === REPLACED_PHOTO)) ||
      erases(child, updating && key !== "create"),
  );

export const asksAnyway = (toolName: string, args: unknown) =>
  RISKY.test(toolName) ||
  fieldsOf(args).some(([key]) => RECEIVES_MAIL.includes(key)) ||
  (toolName === "update_store" &&
    fieldsOf(args).some(([key]) => EMPTYING_A_STORE.includes(key))) ||
  erases(args, toolName.startsWith("update_"));
