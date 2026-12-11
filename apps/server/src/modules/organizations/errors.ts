import { HTTPError } from "elysia";

export class ApiKeyNotFound extends HTTPError.id(
  "API_KEY_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "API key not found";
}
