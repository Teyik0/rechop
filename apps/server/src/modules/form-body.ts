const FORM_NULL = "null";

export const readFormNull =
  (field: string) =>
  ({ body }: { body: unknown }) => {
    if (typeof body === "object" && body !== null) {
      const fields = body as Record<string, unknown>;
      if (fields[field] === FORM_NULL) {
        fields[field] = null;
      }
    }
  };
