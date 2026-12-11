import { LOOPBACK_NAME } from "../../modules/stores/constants";

const LOOPBACK = new RegExp(`^${LOOPBACK_NAME}(?::[0-9]+)?$`, "u");

export const originOf = (host: string) =>
  `${LOOPBACK.test(host) ? "http" : "https"}://${host}`;

export const SHOP_MCP_PATH = "/shop/mcp";

export const shopMcpResource = (host: string) =>
  new URL(SHOP_MCP_PATH, originOf(host)).href;
