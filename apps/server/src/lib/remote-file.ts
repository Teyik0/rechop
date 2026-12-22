import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export const MAX_REMOTE_BYTES = 7 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;

const reserved = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  reserved.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  reserved.addSubnet(network, prefix, "ipv6");
}
const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");

const isPublic = (address: string) =>
  isIP(address) === 6
    ? globalUnicast.check(address, "ipv6") && !reserved.check(address, "ipv6")
    : isIP(address) === 4 && !reserved.check(address, "ipv4");

export const network = {
  request: (url: URL, init: BunFetchRequestInit) => fetch(url, init),
  resolve: async (host: string) =>
    (await lookup(host, { all: true })).map(({ address }) => address),
};

const unlessAborted = <T>(work: Promise<T>, signal: AbortSignal) => {
  const { promise, reject } = Promise.withResolvers<never>();
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  return Promise.race([work, promise]);
};

async function publicAddress(url: URL, signal: AbortSignal) {
  signal.throwIfAborted();
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error(`Refused address: ${url.origin}`);
  }
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  const addresses = isIP(host)
    ? [host]
    : await unlessAborted(network.resolve(host), signal);
  const address = addresses.find((one) => isIP(one) === 4) ?? addresses[0];
  if (!(address && addresses.every(isPublic))) {
    throw new Error(`Not a public address: ${host}`);
  }
  return { address, host };
}

async function readBounded(body: ReadableStream<Uint8Array>) {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > MAX_REMOTE_BYTES) {
      throw new Error("Remote file is too large");
    }
    chunks.push(new Uint8Array(chunk));
  }
  return new Blob(chunks);
}

export async function fetchPublicFile(address: string, deadline: AbortSignal) {
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(TIMEOUT_MS)]);
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each redirect depends on the answer before it
    const target = await publicAddress(url, signal);
    const pinned = new URL(url);
    pinned.hostname =
      isIP(target.address) === 6 ? `[${target.address}]` : target.address;
    const response = await network.request(pinned, {
      decompress: false,
      headers: {
        accept: "image/webp,image/jpeg,image/png",
        "accept-encoding": "identity",
        host: url.host,
        "user-agent": "Mozilla/5.0 (compatible; Rechop; +https://rechop.app)",
      },
      keepalive: false,
      redirect: "manual",
      signal,
      tls: { serverName: target.host },
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (!(response.ok && response.body)) {
      await response.body?.cancel();
      throw new Error(`Remote file answered ${response.status}`);
    }
    if (response.headers.has("content-encoding")) {
      await response.body.cancel();
      throw new Error("Remote file is compressed");
    }
    return await readBounded(response.body);
  }
  throw new Error("Too many redirects");
}
