import { describe, expect, it } from "bun:test";
import { crc32, deflateSync } from "node:zlib";

import { treaty } from "@elysia/eden";
import { MAX_REMOTE_BYTES } from "@rechop/server/lib/remote-file";
import { productsRouter } from "@rechop/server/modules/products";
import { sql } from "drizzle-orm";

import { rateLimitTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createMember,
  createSessionCookie,
  createTestCategory,
  expectDefined,
  file,
  mockRemoteImages,
  mockUtapi,
  randomLowerString,
  translated,
} from "../utils/helper";

const uploads = await mockUtapi();
const remote = await mockRemoteImages();
const signedIn = (cookie: string) =>
  treaty(productsRouter, { headers: { cookie } });
const api = signedIn(await createSessionCookie(testDb));
const photo = `${import.meta.dir}/../public/cumin.webp`;
const category = await createTestCategory({ testDb });

const post = async (
  image: { file: File } | { url: string },
  client = api,
  categoryId = category.id,
) => {
  const name = `remote ${randomLowerString(10)}`;
  return {
    name,
    ...(await client.products.post({
      status: "DRAFT",
      categoryId,
      translations: translated(name),
      images: [{ ...image, position: 0 }],
      variants: [{ prices: [], attributeValueIds: [], stock: null }],
    })),
  };
};

const asked = (host: string) =>
  remote.request.mock.calls.filter(
    ([, init]) =>
      new Headers(init.headers as Record<string, string>).get("host") === host,
  );

const named = (addresses: string[]) => {
  const host = `${crypto.randomUUID()}.example.com`;
  remote.addresses.set(host, addresses);
  return host;
};

const refusal = (url: string) => ({
  status: 422,
  value: {
    code: "IMAGE_URL_UNREACHABLE",
    detail: `Nothing was saved: no image could be read from ${url}. Each address must be public, start with https:// and return a JPEG, PNG or WebP of up to 7 MB and 50 megapixels within 10 seconds, without signing in.`,
  },
});

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};

const blankPng = (side: number) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 1;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(side * (side / 8 + 1)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

describe.concurrent("Images downloaded by address", () => {
  it.each([
    "https://127.0.0.1/a.jpg",
    "https://2130706433/a.jpg",
    "https://0x7f000001/a.jpg",
    "https://10.0.0.1/a.jpg",
    "https://100.64.0.1/a.jpg",
    "https://169.254.169.254/latest/meta-data",
    "https://172.16.0.1/a.jpg",
    "https://192.168.1.1/a.jpg",
    "https://[::1]/a.jpg",
    "https://[::ffff:127.0.0.1]/a.jpg",
    "https://[64:ff9b::7f00:1]/a.jpg",
    "https://[fd00::1]/a.jpg",
    "https://[fe80::1]/a.jpg",
    "https://user:secret@example.com/a.jpg",
    "https://example.com:8443/a.jpg",
  ])("never connects to %s", async (url) => {
    const { error } = await post({ url });
    expect(error).toMatchObject(refusal(url));
    expect(asked(new URL(url).host)).toEqual([]);
  });

  it.each(["http://example.com/a.jpg", "file:///etc/passwd", "nope"])(
    "refuses %s before any request",
    async (url) => {
      const { error } = await post({ url });
      expect(error).toMatchObject({
        status: 422,
        value: { type: "validation" },
      });
    },
  );

  it("checks every address a name resolves to", async () => {
    const hosts = [["127.0.0.1"], ["93.184.215.14", "10.0.0.7"], []].map(named);
    for (const host of hosts) {
      const url = `https://${host}/a.jpg`;
      // biome-ignore lint/performance/noAwaitInLoops: each name is one request
      const { error } = await post({ url });
      expect(error).toMatchObject(refusal(url));
      expect(asked(host)).toEqual([]);
    }
  });

  it("connects to the address it checked, resolved once, under the name's certificate", async () => {
    const host = named(["93.184.215.77"]);
    remote.answers.set(
      `https://${host}/a.webp`,
      () => new Response(Bun.file(photo)),
    );
    const { error } = await post({ url: `https://${host}/a.webp` });
    expect(error).toBeNull();
    expect(
      remote.resolve.mock.calls.filter(([sent]) => sent === host),
    ).toHaveLength(1);
    const [[url, init] = []] = asked(host);
    expect(url?.hostname).toBe("93.184.215.77");
    expect(init).toMatchObject({
      redirect: "manual",
      tls: { serverName: host },
    });
  });

  it("prefers the IPv4 address of a name that has both", async () => {
    const host = named(["2606:2800:21f:cb07:6820:80da:af6b:8b2c", "8.8.4.4"]);
    remote.answers.set(
      `https://${host}/a.webp`,
      () => new Response(Bun.file(photo)),
    );
    const { error } = await post({ url: `https://${host}/a.webp` });
    expect(error).toBeNull();
    expect(asked(host).map(([url]) => url.hostname)).toEqual(["8.8.4.4"]);
  });

  it("follows a redirect to a public address, and checks each step again", async () => {
    const target = remote.serveFile(photo);
    const moved = (location: string) =>
      remote.serve(
        () => new Response(null, { status: 302, headers: { location } }),
      );
    const { error: followed } = await post({ url: moved(target) });
    expect(followed).toBeNull();

    const inside = named(["10.1.2.3"]);
    for (const location of [
      `https://${inside}/a.jpg`,
      "https://169.254.169.254/latest/meta-data",
      "http://example.com/a.jpg",
      "file:///etc/passwd",
    ]) {
      const url = moved(location);
      // biome-ignore lint/performance/noAwaitInLoops: each redirect is one request
      const { error } = await post({ url });
      expect(error).toMatchObject(refusal(url));
    }
    expect(asked(inside)).toEqual([]);
  });

  it("stops a redirect loop and a body without end", async () => {
    const loop: string = remote.serve(
      () => new Response(null, { status: 302, headers: { location: loop } }),
    );
    const { error: looped } = await post({ url: loop });
    expect(looped).toMatchObject(refusal(loop));
    expect(asked(new URL(loop).host)).toHaveLength(4);

    let sent = 0;
    const endless = remote.serve(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              sent += 65_536;
              controller.enqueue(new Uint8Array(65_536));
            },
          }),
        ),
    );
    const { error } = await post({ url: endless });
    expect(error).toMatchObject(refusal(endless));
    expect(sent).toBeLessThan(MAX_REMOTE_BYTES * 2);
  });

  it("refuses a compressed answer, which could expand past the limit", async () => {
    const url = remote.serve(
      () =>
        new Response(Bun.gzipSync(new Uint8Array(1000)), {
          headers: { "content-encoding": "gzip" },
        }),
    );
    const { error } = await post({ url });
    expect(error).toMatchObject(refusal(url));
    const [[, init] = []] = asked(new URL(url).host);
    expect(init).toMatchObject({ decompress: false });
  });

  it("gives up on a name server that never answers", async () => {
    const host = `${crypto.randomUUID()}.example.com`;
    remote.silent.add(host);
    const url = `https://${host}/a.jpg`;
    const { error } = await post({ url });
    expect(error).toMatchObject(refusal(url));
    expect(asked(host)).toEqual([]);
  });

  it("refuses a small file that declares a huge image, sent or downloaded", async () => {
    const bomb = blankPng(8000);
    expect(bomb.length).toBeLessThan(50_000);
    const url = remote.serve(() => new Response(bomb));
    const [downloaded, sent] = await Promise.all([
      post({ url }),
      post({ file: new File([bomb], "bomb.png", { type: "image/png" }) }),
    ]);
    expect(downloaded.error).toMatchObject(refusal(url));
    expect(sent.error).toMatchObject({
      status: 400,
      value: { code: "INVALID_IMAGE" },
    });
    expect(
      uploads.uploadedFiles.filter(({ name }) =>
        name.startsWith(sent.name.replaceAll(" ", "-")),
      ),
    ).toEqual([]);
  });

  it("limits the images one merchant imports by address, not the files", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const own = await createTestCategory({ testDb, organizationId });
    await testDb.db.insert(rateLimitTable).values({
      key: `image-url:organization:${organizationId}`,
      count: 1000,
      resetAt: sql`now() + interval '10 minutes'`,
    });
    const client = signedIn(cookie);
    const url = remote.serveFile(photo);
    const { error } = await post({ url }, client, own.id);
    expect(error).toMatchObject({
      status: 429,
      value: { code: "IMAGE_URL_LIMIT_REACHED", resetAt: expect.any(Date) },
    });
    expect(asked(new URL(url).host)).toEqual([]);

    const [byFile, other] = await Promise.all([
      post({ file: file(photo) }, client, own.id),
      post({ url }),
    ]);
    expect(byFile.error).toBeNull();
    expect(other.error).toBeNull();
    expectDefined(other.data);
  });
});
