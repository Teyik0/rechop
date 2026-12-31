import { messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

// Stripe sends the customer back here with the id of its session.
const sessionId = new URLSearchParams(window.location.search).get("session_id");
if (sessionId) {
  const { data, error } = await rechop.settle({ sessionId });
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
}
