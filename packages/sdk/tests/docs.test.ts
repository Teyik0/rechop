import { describe, expect, test } from "bun:test";

import { DOC_FILES, staleDocs } from "../docs/sync";
import * as admin from "../src/admin";
import * as main from "../src/index";
import * as react from "../src/react";
import { createRechop } from "../src/rechop";

const methodsOf = (value: object, prefix = ""): string[] =>
  Object.entries(value).flatMap(([name, member]) =>
    member && typeof member === "object" && !Array.isArray(member)
      ? methodsOf(member, `${prefix}${name}.`)
      : [`${prefix}${name}`],
  );

const CODE = /```[\s\S]*?```|`[^`\n]+`/gu;

const documentedCode = async () =>
  (await Promise.all(DOC_FILES.map((path) => Bun.file(path).text())))
    .flatMap((text) => text.match(CODE) ?? [])
    .join("\n");

const isNamed = (code: string, name: string) =>
  new RegExp(`(?<![\\w$])${name.replaceAll(".", "\\.")}(?![\\w$])`, "u").test(
    code,
  );

describe.concurrent("the documentation", () => {
  test("shows the code of the files it names", () => {
    expect(staleDocs().map(({ path }) => path)).toEqual([]);
  });

  test("names every export and every method", async () => {
    const code = await documentedCode();
    const named = [
      ...Object.keys(main),
      ...Object.keys(react),
      ...Object.keys(admin),
      ...methodsOf(createRechop({ storeId: "store" })),
      ...methodsOf(admin.createRechopAdmin({ accessToken: "token" })),
    ];
    expect(named.filter((name) => !isNamed(code, name))).toEqual([]);
  });
});
