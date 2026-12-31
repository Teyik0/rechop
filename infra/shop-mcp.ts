const SHOP_MCP_PATH = "/shop/mcp";
const NEVER_FORWARDED = [
  "authorization",
  "cookie",
  "x-api-key",
  "x-proxy-secret",
  "x-public-origin",
  "x-shopper-ip",
];

export const isShopMcp = (pathname: string) => pathname === SHOP_MCP_PATH;

export const readSecret = async (path: string): Promise<string> => {
  try {
    return await Bun.file(path).text();
  } catch {
    return "";
  }
};

export const toShopMcp = (
  request: Request,
  hostname: string,
  secret: string,
) => {
  for (const name of NEVER_FORWARDED) {
    request.headers.delete(name);
  }
  request.headers.set("x-public-origin", `https://${hostname}`);
  request.headers.set("x-proxy-secret", secret);
  return request;
};
