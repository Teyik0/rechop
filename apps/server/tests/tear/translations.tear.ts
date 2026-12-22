import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import { spiceWorldMerchant } from "./clients";
import { uniqueName } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  driftBaseline,
  readDrifts,
} from "./invariants";
import type { Round, WriteReply } from "./rounds";
import { assertWrite, newRound, replyOf, roundOf, startRound } from "./rounds";

const { file, LOCALE } = await import("../utils/helper");

const image = `${import.meta.dir}/../public/cumin.webp`;
const SPANISH = "es" as const;
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const oneWinner = (rs: readonly Outcome[], loser: Outcome, name: string) =>
  rs.length > 0 && assertOneWinner(rs, loser, name);

type Act =
  | { op: "rename" | "translate"; name: string; version: number }
  | { op: "dropLanguage" | "addLanguage" };

interface Reply extends WriteReply {
  name?: string;
}

const openTexts = async () => {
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
};
const readTexts = async (app: Awaited<ReturnType<typeof openTexts>>) => {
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
};

const textHost = host({
  open: openTexts,
  observe: readTexts,
  async act(app, a: Act): Promise<Reply> {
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
    const version = done.data?.version ?? null;
    return { ...replyOf(a.op, done, version, a.version), name: a.name };
  },
});
interface State {
  round: Round<Reply, Awaited<ReturnType<typeof readTexts>>>;
}

export default test<Act, State, { catalog: typeof textHost }>({
  id: "translations-language",
  description: "A translation never outlives its language.",
  maxSteps: 12,
  concurrency: 2,
  cover: { "edit-race": 20, "edit-vs-drop": 10 },
  hosts: { catalog: textHost },
  state: () => ({ round: newRound() }),
  choices({ snapshots: { catalog: s }, apps: { catalog: app } }) {
    const op = s.es === null ? "translate" : "rename";
    return [
      ...(s.language ? [`${app.name} uno`, `${app.name} dos`] : [])
        .filter((name) => name !== s.es)
        .map((name) => choice<Act>({ op, name, version: s.version })),
      choice<Act>({ op: s.language ? "dropLanguage" : "addLanguage" }),
    ];
  },
  act(w, a) {
    startRound(w, w.snapshots.catalog);
    w.hosts.catalog.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    const edit = [CONFLICT.code, "PATCH_REJECTED"];
    w.state.round.replies.push(r);
    assertWrite(r, {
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
    const { before, of } = roundOf(w);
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
    expect(s.es, "text-is-what-was-sent").toEqual(
      drops.length ? null : (won?.name ?? (before ?? s).es),
    );
  },
});
