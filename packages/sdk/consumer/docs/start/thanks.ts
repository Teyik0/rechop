import { messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

// Stripe sends the customer back here with the id of its session.
const sessionId = new URLSearchParams(window.location.search).get("session_id");
const again = element<HTMLButtonElement>("again");
const settleOrder = async (id: string) => {
  const { data, error } = await rechop.settle({ sessionId: id });
  // The payment may have gone through even when the answer failed: offer to read it again.
  again.hidden = data !== null;
  if (data) {
    // Empties the cart once the order placed from this browser is paid.
    rechop.cart.close(data);
    element("thanks").textContent =
      data.status === "PAID"
        ? `Thank you: order ${data.orderNumber} is paid.`
        : `Order ${data.orderNumber}: ${data.status}`;
  } else {
    element("thanks").textContent = messageOf(error, locale);
  }
};
if (sessionId) {
  again.addEventListener("click", () => settleOrder(sessionId));
  await settleOrder(sessionId);
}
