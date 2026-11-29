import { HTTPError } from "elysia";

export class UserNotFound extends HTTPError.id("USER_NOT_FOUND", "Not Found") {
  override readonly detail = "User not found";
}
