import { HTTPError } from "elysia";

export class WithdrawalLimitReached extends HTTPError.id(
  "WITHDRAWAL_LIMIT_REACHED",
  "Too Many Requests",
) {
  override readonly detail =
    "Too many withdrawals were sent: nothing was recorded. Try again later, or write to the seller, which counts as much as this form.";
}

export class WithdrawalNotFound extends HTTPError.id(
  "WITHDRAWAL_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Withdrawal not found";
}
