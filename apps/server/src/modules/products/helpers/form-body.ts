const FORM_NULL = "null";

export const readNullFormRate = ({ body }: { body: unknown }) => {
  if (
    typeof body === "object" &&
    body !== null &&
    "taxRate" in body &&
    body.taxRate === FORM_NULL
  ) {
    body.taxRate = null;
  }
};
