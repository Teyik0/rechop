import { Elysia, ValidationError } from "elysia";

export const validationPlugin = new Elysia({
  normalize: false,
  name: "validation",
}).onError("global", ({ error, set, status }) => {
  if (!(error instanceof ValidationError) || error.type === "response") {
    return;
  }
  const { payload } = error;
  set.headers["content-type"] = "application/problem+json";
  return status(422, {
    type: "validation",
    code: "validation",
    title: "Validation Error",
    status: 422,
    detail: error.message,
    on: error.type ?? "unknown",
    property: "property" in payload ? payload.property : "root",
  } as const);
});
