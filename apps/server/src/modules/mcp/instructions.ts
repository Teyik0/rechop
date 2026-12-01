export const MCP_INSTRUCTIONS = [
  "Product questions: start with list_products; call get_product only with an id from it.",
  "Order questions: start with list_orders; call get_order only with an id from it.",
  "Money over a period: revenue. Counts, backlog or shipping delay: order_facets.",
  "Rankings such as lowest stock or highest price: one sorted list call answers them. Facets tools only count; do not use them to double-check a list.",
  "Before any tool that changes data, state the exact change and wait for the user's confirmation.",
].join("\n");
