import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";

import ts from "typescript-5";

const [wasPath, nowPath, preview] = Bun.argv.slice(2);
if (!(wasPath && nowPath)) {
  throw new Error(
    "Usage: bun contract/compatible.ts <published contract.gen.ts> <new contract.gen.ts> [--preview]",
  );
}

const SECTIONS = {
  data: "a field sites read is gone",
  body: "a field sites send is no longer accepted",
  query: "a parameter sites send is no longer accepted",
} as const;
const ACCOUNT_ROUTES = [
  "account",
  "accountCode",
  "accountDeletion",
  "accountExport",
  "accountGoogle",
  "accountGoogleUnlinked",
  "accountOrders",
  "accountSession",
  "accountSessionClosed",
  "accountSessions",
  "accountUpdate",
  "addressRead",
  "addressSuggestions",
];
const MESSAGE_LENGTH = 600;
const CHECK = /^export const (?<route>\w+)_(?<section>\w+):/u;
const ROUTE = /^ {2}(?<route>\w+): \{$/gmu;
const dir = await mkdtemp(`${tmpdir()}/rechop-contract-`);
await Bun.write(`${dir}/was.ts`, Bun.file(wasPath));
await Bun.write(`${dir}/now.ts`, Bun.file(nowPath));

const routesOf = async (path: string) =>
  [...(await Bun.file(path).text()).matchAll(ROUTE)].map(
    ({ groups }) => groups?.route ?? "",
  );
const was = await routesOf(wasPath);
const now = new Set(await routesOf(nowPath));
const PREVIEW = new Set(preview === "--preview" ? was : ACCOUNT_ROUTES);
const unknown = [...PREVIEW].filter(
  (route) => !(was.includes(route) || now.has(route)),
);
if (unknown.length) {
  throw new Error(
    `PREVIEW names routes that neither contract has: ${unknown.join(", ")}`,
  );
}
const problems = was
  .filter((route) => !now.has(route))
  .map((route) => ({ route, text: `${route}: the route is gone` }));
const kept = was.filter((route) => now.has(route));

const checks = kept.flatMap((route) => [
  `export const ${route}_data: Was["${route}"]["data"] = take<Now["${route}"]["data"]>();`,
  `export const ${route}_body: Now["${route}"]["body"] = take<Was["${route}"]["body"]>();`,
  `export const ${route}_query: Now["${route}"]["query"] = take<Was["${route}"]["query"]>();`,
  `export const ${route}_refused: never = take<Changed<Was["${route}"]["refused"], Now["${route}"]["refused"]>>();`,
  `export const ${route}_codes: never = take<Exclude<Codes<Was["${route}"]["refused"]>, Codes<Now["${route}"]["refused"]>>>();`,
]);
const HEADER = [
  'import type { Contract as Was } from "./was";',
  'import type { Contract as Now } from "./now";',
  "declare const take: <Type>() => Type;",
  "type Codes<Refused> = Refused extends { code: infer Code extends string } ? (string extends Code ? never : Code) : never;",
  'type Read<Refused> = Refused extends unknown ? Omit<Refused, "detail" | "instance" | "title" | "type"> : never;',
  "type Changed<Old, New> = { [Code in Codes<Old> & Codes<New>]: Read<Extract<New, { code: Code }>> extends Read<Extract<Old, { code: Code }>> ? never : Code }[Codes<Old> & Codes<New>];",
];
await Bun.write(`${dir}/check.ts`, [...HEADER, ...checks].join("\n"));

const program = ts.createProgram([`${dir}/check.ts`], {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
});
const checker = program.getTypeChecker();

for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
  const line =
    diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
      .line ?? 0;
  const check = checks[line - HEADER.length] ?? "";
  const { route, section } = CHECK.exec(check)?.groups ?? {};
  const message = ts
    .flattenDiagnosticMessageText(diagnostic.messageText, "\n")
    .slice(0, MESSAGE_LENGTH);
  problems.push({
    route: route ?? "",
    text: `${route ?? diagnostic.file?.fileName}.${section ?? ""}: ${message}`,
  });
}

const isObject = (type: ts.Type) =>
  Boolean(type.flags & ts.TypeFlags.Object) &&
  !checker.isArrayType(type) &&
  !checker.isTupleType(type) &&
  type.getSymbol()?.getName() !== "Date";

const literalOf = (type: ts.Type) => {
  if (type.isStringLiteral()) {
    return type.value;
  }
  return type.isNumberLiteral() ? String(type.value) : undefined;
};

const branchKeyOf = (members: readonly ts.Type[]) => {
  const objects = members.filter(isObject);
  const [first] = objects;
  if (!first || objects.length < 2) {
    return;
  }
  return checker
    .getPropertiesOfType(first)
    .map(({ name }) => name)
    .find((name) =>
      objects.every((member) => {
        const property = member.getProperty(name);
        return (
          property !== undefined &&
          literalOf(checker.getTypeOfSymbol(property)) !== undefined
        );
      }),
    );
};

const labelOf = (member: ts.Type, key: string | undefined, prefix: string) => {
  const property = key === undefined ? undefined : member.getProperty(key);
  const value = property && literalOf(checker.getTypeOfSymbol(property));
  return value === undefined ? prefix : `${prefix}<${key}=${value}>`;
};

const keysOf = (
  type: ts.Type,
  prefix: string,
  into: Set<string>,
  depth = 0,
): Set<string> => {
  if (depth > 20) {
    return into;
  }
  const members = type.isUnion() ? type.types : [type];
  const key = branchKeyOf(members);
  for (const member of members) {
    if (checker.isArrayType(member) || checker.isTupleType(member)) {
      for (const item of checker.getTypeArguments(member as ts.TypeReference)) {
        keysOf(item, `${prefix}[]`, into, depth + 1);
      }
      continue;
    }
    if (isObject(member)) {
      const branch = labelOf(member, key, prefix);
      for (const property of checker.getPropertiesOfType(member)) {
        const path = `${branch}.${property.name}`;
        into.add(path);
        keysOf(checker.getTypeOfSymbol(property), path, into, depth + 1);
      }
    }
  }
  return into;
};

const contractOf = (file: string) => {
  const source = program.getSourceFile(`${dir}/${file}`);
  const contract = source?.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) &&
      statement.name.text === "Contract",
  );
  if (!contract) {
    throw new Error(`${file} has no Contract`);
  }
  return checker.getTypeAtLocation(contract);
};

const oldContract = contractOf("was.ts");
const newContract = contractOf("now.ts");
for (const route of kept) {
  for (const [section, loss] of Object.entries(SECTIONS)) {
    const sectionOf = (contract: ts.Type) => {
      const symbol = contract.getProperty(route);
      const sections = symbol && checker.getTypeOfSymbol(symbol);
      const sent = sections?.getProperty(section);
      return keysOf(
        sent ? checker.getTypeOfSymbol(sent) : checker.getNeverType(),
        section,
        new Set(),
      );
    };
    const still = sectionOf(newContract);
    for (const path of sectionOf(oldContract)) {
      if (!still.has(path)) {
        problems.push({ route, text: `${route}.${path}: ${loss}` });
      }
    }
  }
}

const previewed = problems.filter(({ route }) => PREVIEW.has(route));
const blocking = problems.filter(({ route }) => !PREVIEW.has(route));

if (previewed.length) {
  console.log(
    [
      "These routes are a preview until a merchant's own site uses them: these breaks do not fail the check. Say each one in the pull request, with before and after.",
      ...previewed.map(({ text }) => text),
    ].join("\n\n"),
  );
  for (const { text } of previewed) {
    const line = text
      .replaceAll("%", "%25")
      .replaceAll("\r", "%0D")
      .replaceAll("\n", "%0A");
    console.log(
      `::warning title=A preview route of @rechop/sdk broke::${line}`,
    );
  }
}
if (blocking.length) {
  console.error(
    [
      "This change breaks sites that run the published @rechop/sdk: a public route may gain fields and routes, never lose or rename one, nor require a new field.",
      ...blocking.map(({ text }) => text),
    ].join("\n\n"),
  );
  process.exit(1);
}
console.log(
  previewed.length
    ? `The public routes that are not a preview keep every promise of ${wasPath}`
    : `The public routes keep every promise of ${wasPath}`,
);
