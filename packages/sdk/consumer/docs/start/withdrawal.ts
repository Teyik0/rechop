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
  const recorded = `Recorded on ${data.receivedAt.toLocaleString(locale)}.`;
  const receipts = {
    SENDING: "A receipt is on its way by email.",
    SENT_BEFORE: "Its receipt was already sent by email.",
    HELD: "The seller will send your receipt.",
  };
  element("answer").textContent = `${recorded} ${receipts[data.receipt]}`;
});
