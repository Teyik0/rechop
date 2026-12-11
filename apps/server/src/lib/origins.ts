const LOOPBACK =
  /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$|\.localhost(?::\d+)?$/u;

export const originOf = (host: string) =>
  `${LOOPBACK.test(host) ? "http" : "https"}://${host}`;

export const SHOP_MCP_PATH = "/shop/mcp";

export const shopMcpResource = (host: string) =>
  new URL(SHOP_MCP_PATH, originOf(host)).href;
