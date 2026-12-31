import { messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

const form = element<HTMLFormElement>("withdrawal");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const typed = new FormData(form);
  const { data, error } = await rechop.withdraw(
    {
      orderNumber: Number(typed.get("orderNumber")),
      email: String(typed.get("email") ?? ""),
      name: String(typed.get("name") ?? ""),
    },
    { locale },
  );
  if (error) {
    element("answer").textContent = messageOf(error, locale);
    return;
  }
  element("answer").textContent =
    data.receipt === "HELD"
      ? "Recorded. The seller will send your receipt."
      : `Recorded on ${data.receivedAt.toLocaleString(locale)}. A receipt is on its way by email.`;
});
