import type { DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as ProductModel from "@rechop/server/modules/products/model";

import { query, spiceWorldMerchant } from "./clients";
import { newSingle, uniqueName } from "./fixtures";
import { spiceWorldStoreId } from "./harness";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { file, LOCALE } = await import("../utils/helper");

const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const image = `${import.meta.dir}/../public/cumin.webp`;
const SPANISH = "es" as const;
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const GONE = { status: 404, code: "PRODUCT_NOT_FOUND" };

interface Reply extends Outcome {
  id?: string;
  ids?: readonly string[];
  op: string;
  sent: number | null;
  version: number | null;
}
interface Round {
  replies: Reply[];
  step: number;
}
type Hosts<H> = { catalog: H };

const round = (): Round => ({ step: 0, replies: [] });
const replyOf = (
  op: string,
  { status, error }: { status: number; error: { value: unknown } | null },
  version: number | null = null,
  sent: number | null = null,
): Reply => ({ op, status, code: codeOf(error), version, sent });
const send = <A>(w: { hosts: Hosts<{ send: (a: A) => unknown }> }, a: A) => {
  w.hosts.catalog.send(a);
};
/** Keeps the reply with its round, then asserts it won, bumping the version once, or was refused as allowed. */
const keep = (
  w: { state: Round },
  step: number,
  r: Reply,
  refusals: Record<string, string[]>,
) => {
  if (w.state.step !== step) {
    w.state = { step, replies: [] };
  }
  w.state.replies.push(r);
  assert(
    r.status !== null && r.status < 300
      ? r.sent === null || r.version === r.sent + 1
      : (refusals[r.op] ?? []).includes(r.code ?? ""),
    `${r.op}-outcome`,
    JSON.stringify(r),
  );
};
/** Copies of one write in a round: one wins, the others lose as `loser`. */
const oneWinner = (rs: readonly Outcome[], loser: Outcome, name: string) =>
  rs.length > 0 && assertOneWinner(rs, loser, name);
/** The current round's replies of these ops. */
const roundOf =
  (w: { step: number; state: DeepReadonly<Round> }) =>
  (...ops: string[]) =>
    w.state.step === w.step
      ? w.state.replies.filter(({ op }) => ops.includes(op))
      : [];

const EDITS = ["reprice", "publish", "join", "leave"] as const;
type Edit = (typeof EDITS)[number];
type ProductAct =
  | { op: Edit; id: string; body: ProductModel.patchBody; version: number }
  | { op: "delete"; id: string }
  | { op: "order"; ids: string[]; version: number };

const productHost = host({
  async open() {
    const { api } = await spiceWorldMerchant();
    const prices = { [spiceWorldStoreId]: 1000 };
    const made = [0, 1, 2].map(() => newSingle(api, { prices, quantity: 2 }));
    const items = await Promise.all(made);
    const ids = items.map(({ productId }) => productId);
    const handle = uniqueName("set", "-");
    const { data, error } = await api.collections.post({
      handle,
      translations: [{ locale: LOCALE, name: handle }],
      productIds: ids.slice(0, 2),
    });
    assert(data, "open-collection", JSON.stringify(error?.value));
    const baseline = await driftBaseline();
    return { api, items, ids, set: data.id, handle, baseline };
  },
  async act(app, a: ProductAct): Promise<Reply> {
    if (a.op === "order") {
      const done = await app.api
        .collections({ id: app.set })
        .patch({ productIds: a.ids }, { headers: { "x-version": a.version } });
      const { version = null, productIds: ids } = done.data ?? {};
      return { ...replyOf(a.op, done, version, a.version), ids };
    }
    const product = app.api.products({ id: a.id });
    if (a.op === "delete") {
      return { ...replyOf(a.op, await product.delete()), id: a.id };
    }
    const headers = { "x-version": a.version };
    const done = await product.patch(a.body, { headers });
    const version = done.data?.version ?? null;
    return { ...replyOf(a.op, done, version, a.version), id: a.id };
  },
  async observe(app) {
    const { ids } = app;
    const [set, inSet, listed, read, sold] = await Promise.all([
      app.api.collections({ id: app.set }).get(),
      app.api.products.get({
        query: { locale: LOCALE, collection: app.handle },
      }),
      app.api.products.get({
        query: { locale: LOCALE, ids, storeId: spiceWorldStoreId },
      }),
      Promise.all(ids.map((id) => app.api.products({ id }).get(query))),
      Promise.all(ids.map((id) => shop.products({ id }).get(query))),
    ]);
    assert(set.data && listed.data, "read-lists", JSON.stringify(set.error));
    const products = ids.map((id, index) => {
      const [p, shelf] = [read[index]?.data, sold[index]];
      const row = listed.data.find((one) => one.id === id);
      return {
        id,
        product: p && {
          version: p.version,
          status: p.status,
          price: p.variants[0]?.prices[spiceWorldStoreId] ?? null,
          member: p.collectionIds.includes(app.set),
        },
        listed: row ? [row.priceMin, row.priceMax, row.stockState] : null,
        sold: shelf?.data
          ? [shelf.data.priceMin, shelf.data.stockState]
          : codeOf(shelf?.error ?? null),
      };
    });
    return {
      products,
      members: set.data.productIds,
      version: set.data.version,
      inSet: inSet.data?.map(({ id }) => id) ?? null,
      drifts: await readDrifts(app.baseline),
    };
  },
});

export default test<ProductAct, Round, Hosts<typeof productHost>>({
  id: "catalog-products",
  description: "One edit per version; list, shop and collection show it.",
  maxSteps: 10,
  concurrency: 2,
  cover: {
    "edit-race": 10,
    "order-race": 20,
    "order-vs-member": 10,
    "edit-vs-delete": 5,
  },
  hosts: { catalog: productHost },
  state: round,
  choices({ snapshots: { catalog: s }, apps: { catalog: app } }) {
    const live = s.products.flatMap(({ id, product: p }) =>
      p ? [{ id, p }] : [],
    );
    const ids = live.map(({ id }) => id);
    const order = (to: string[]) =>
      choice<ProductAct>({ op: "order", ids: to, version: s.version }, 4);
    return [
      ...[ids, ids.toReversed()]
        .filter((to) => to.join() !== s.members.join())
        .map(order),
      ...live.flatMap(({ id, p }) => {
        const edit = (op: Edit, body: ProductModel.patchBody) =>
          choice<ProductAct>({ op, id, body, version: p.version });
        const amount = p.price === 1200 ? 1500 : 1200;
        const update = [{ storeId: spiceWorldStoreId, amount }];
        const variant = app.items[app.ids.indexOf(id)]?.variantId ?? "";
        return [
          edit("reprice", {
            variants: { update: [{ id: variant, prices: { update } }] },
          }),
          edit("publish", {
            status: p.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED",
          }),
          p.member
            ? edit("leave", { collections: { remove: [app.set] } })
            : edit("join", { collections: { add: [app.set] } }),
          choice<ProductAct>({ op: "delete", id }),
        ];
      }),
    ];
  },
  act: send,
  reply(w, sent, raw) {
    const r = raw as Reply;
    const a = sent.action;
    const edit = [CONFLICT.code, GONE.code];
    keep(w, sent.step, r, {
      ...Object.fromEntries(EDITS.map((op) => [op, edit])),
      delete: [GONE.code],
      order: [CONFLICT.code, "PATCH_REJECTED"],
    });
    if (a.op === "order" && r.status === 200) {
      expect(r.ids, "order-applied").toEqual(a.ids);
    }
  },
  check(w) {
    const s = w.snapshots.catalog;
    assertNoDrift(s.drifts);
    const live = s.products.flatMap(({ id, product }) => (product ? [id] : []));
    expect(
      s.members.filter((id) => live.includes(id)),
      "members-live-once",
    ).toEqual([...new Set(s.members)]);
    expect(s.inSet, "collection-list-follows-members").toEqual(s.members);
    const of = roundOf(w);
    const deletes = of("delete");
    const edits = of(...EDITS);
    const orders = of("order");
    for (const { id, product: p, listed, sold } of s.products) {
      const mine = edits.filter((r) => r.id === id);
      const deleted = deletes.filter((r) => r.id === id);
      oneWinner(deleted, GONE, "delete-one-winner");
      if (mine.length === 2 && !deleted.length) {
        w.collect("edit-race");
        assertOneWinner(mine, CONFLICT, "edit-one-winner");
      }
      if (mine.length && deleted.length) {
        w.collect("edit-vs-delete");
      }
      assert(
        deleted.length || mine.every(({ code }) => code !== GONE.code),
        "edit-gone-only-when-deleted",
        JSON.stringify(mine),
      );
      if (!p) {
        expect([listed, sold], "deleted-unlisted").toEqual([null, GONE.code]);
        continue;
      }
      const won = mine.find(({ status }) => status === 200);
      expect(p.version, "version-of-winner").toEqual(won?.version ?? p.version);
      const [low, high, state = null] = listed ?? [];
      expect([low, high], "list-row-prices").toEqual([p.price, p.price]);
      expect(sold, "shop-shows-published-only").toEqual(
        p.status === "PUBLISHED" ? [p.price, state] : GONE.code,
      );
      expect(p.member, "membership").toEqual(s.members.includes(id));
    }
    if (orders.length === 2) {
      w.collect("order-race");
      assertOneWinner(orders, CONFLICT, "order-one-winner");
    }
    if (orders.length && of("join", "leave").length) {
      w.collect("order-vs-member");
    }
    for (const { code } of orders) {
      assert(
        (code !== "PATCH_REJECTED" || deletes.length) &&
          (code !== CONFLICT.code ||
            orders.length + of("join", "leave").length === 2),
        "order-refused-only-for-a-round-write",
        JSON.stringify([...orders, ...edits, ...deletes]),
      );
    }
  },
});

type TextAct =
  | { op: "rename" | "translate"; name: string; version: number }
  | { op: "dropLanguage" | "addLanguage" };

const textHost = host({
  async open() {
    const { api } = await spiceWorldMerchant();
    const { data: languages } = await api.locales.get();
    if (!languages?.some(({ code }) => code === SPANISH)) {
      const added = await api.locales.post({ code: SPANISH });
      assert(added.data, "open-language", JSON.stringify(added.error?.value));
    }
    const name = uniqueName("herbs");
    const { data, error } = await api.categories.post({
      translations: [
        { locale: LOCALE, name },
        { locale: SPANISH, name: `${name} es` },
      ],
      file: file(image),
    });
    assert(data, "open-category", JSON.stringify(error?.value));
    return { api, id: data.id, name, baseline: await driftBaseline() };
  },
  async act(app, a: TextAct): Promise<Reply> {
    if (!("name" in a)) {
      const language = app.api.locales({ code: SPANISH });
      return replyOf(
        a.op,
        await (a.op === "addLanguage"
          ? app.api.locales.post({ code: SPANISH })
          : language.delete()),
      );
    }
    const edit = [{ locale: SPANISH, name: a.name }];
    const translations =
      a.op === "rename" ? { update: edit } : { create: edit };
    const done = await app.api
      .categories({ id: app.id })
      .patch({ translations }, { headers: { "x-version": a.version } });
    return replyOf(a.op, done, done.data?.version ?? null, a.version);
  },
  async observe(app) {
    const [category, languages] = await Promise.all([
      app.api.categories({ id: app.id }).get(),
      app.api.locales.get(),
    ]);
    assert(category.data, "read-category", JSON.stringify(category.error));
    const { version, name } = category.data;
    return {
      version,
      es: name[SPANISH] ?? null,
      language: Boolean(languages.data?.some(({ code }) => code === SPANISH)),
      drifts: await readDrifts(app.baseline),
    };
  },
});

export const translations = test<TextAct, Round, Hosts<typeof textHost>>({
  id: "catalog-translation-language",
  description: "A translation never outlives its language.",
  maxSteps: 10,
  concurrency: 2,
  cover: { "edit-race": 20, "edit-vs-drop": 10 },
  hosts: { catalog: textHost },
  state: round,
  choices({ snapshots: { catalog: s }, apps: { catalog: app } }) {
    const op = s.es === null ? "translate" : "rename";
    return [
      ...(s.language ? [`${app.name} uno`, `${app.name} dos`] : [])
        .filter((name) => name !== s.es)
        .map((name) => choice<TextAct>({ op, name, version: s.version })),
      choice<TextAct>({ op: s.language ? "dropLanguage" : "addLanguage" }),
    ];
  },
  act: send,
  reply(w, sent, raw) {
    const edit = [CONFLICT.code, "PATCH_REJECTED"];
    keep(w, sent.step, raw as Reply, {
      rename: edit,
      translate: edit,
      dropLanguage: ["LOCALE_NOT_FOUND"],
      addLanguage: ["LOCALE_ALREADY_EXISTS"],
    });
  },
  check(w) {
    const s = w.snapshots.catalog;
    assertNoDrift(s.drifts);
    assert(
      s.es === null || s.language,
      "text-needs-language",
      JSON.stringify(s),
    );
    const of = roundOf(w);
    const [edits, drops, adds] = [
      of("rename", "translate"),
      of("dropLanguage"),
      of("addLanguage"),
    ];
    oneWinner(drops, { status: 404, code: "LOCALE_NOT_FOUND" }, "drop-won");
    oneWinner(adds, { status: 409, code: "LOCALE_ALREADY_EXISTS" }, "add-won");
    if (edits.length && drops.length) {
      w.collect("edit-vs-drop");
    }
    if (edits.length === 2) {
      w.collect("edit-race");
      if (!drops.length) {
        assertOneWinner(edits, CONFLICT, "edit-one-winner");
      }
    }
    assert(
      drops.length || edits.every(({ code }) => code !== "PATCH_REJECTED"),
      "edit-refused-only-for-dropped-language",
      JSON.stringify(edits),
    );
    const won = edits.find(({ status }) => status === 200);
    expect(s.version, "version-of-winner").toEqual(won?.version ?? s.version);
  },
});
