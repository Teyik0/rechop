import ts from "typescript-5";

const ROOT = `${import.meta.dir}/..`;
const SHARED = `${ROOT}/src/shared.ts`;
const [, , outDir] = Bun.argv;
const ROUTES = `${import.meta.dir}/routes.ts`;
const ADMIN_ROUTES = `${import.meta.dir}/admin-routes.ts`;
const OUTPUT = `${outDir ?? `${ROOT}/src`}/contract.gen.ts`;
const ADMIN_OUTPUT = `${outDir ?? `${ROOT}/src`}/admin.gen.ts`;
const SHARED_OUTPUT = `${outDir ?? import.meta.dir}/shared.gen.d.ts`;
const ALIASED_MEMBERS = 8;
const ALIAS_NAMES: Record<string, string> = { code: "Locale" };
const DEPTH_LIMIT = 40;
const SECTIONS = ["body", "query", "data", "refused"] as const;
const REVIVED = new Set<string>(["data", "refused"]);
const PLAIN =
  /^(?:"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|string|number|boolean|null|undefined|unknown|never|true|false)$/u;

const config = ts.getParsedCommandLineOfConfigFile(
  `${ROOT}/tsconfig.json`,
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
    },
  },
);
if (!config) {
  throw new Error("packages/sdk/tsconfig.json cannot be read");
}
const program = ts.createProgram([ROUTES, SHARED, ADMIN_ROUTES], {
  ...config.options,
  noEmit: true,
  incremental: false,
});
const checker = program.getTypeChecker();

let aliases = new Map<string, string>();
let aliasNames = new Map<string, string>();
const unreadable: string[] = [];

const pascal = (name: string) =>
  name.replace(
    /(?:^|[^a-zA-Z0-9]+)(?<letter>[a-zA-Z0-9])/gu,
    (_, letter: string) => letter.toUpperCase(),
  );

const aliasOf = (key: string, union: string) => {
  const known = aliasNames.get(union);
  if (known) {
    return known;
  }
  const base = ALIAS_NAMES[key] ?? (pascal(key) || "Union");
  let name = base;
  for (let suffix = 2; aliases.has(name); suffix += 1) {
    name = `${base}${suffix}`;
  }
  aliases.set(name, union);
  aliasNames.set(union, name);
  return name;
};

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;
const quoteKey = (name: string) =>
  IDENTIFIER.test(name) ? name : JSON.stringify(name);

type Path = (string | 0)[];

interface Walk {
  dates: Path[] | undefined;
  key: string;
  path: Path;
  seen: Set<ts.Type>;
}

const isDate = (type: ts.Type) => type.getSymbol()?.getName() === "Date";
const isFile = (type: ts.Type) => type.getSymbol()?.getName() === "File";

const step = (walk: Walk, key: string, segment: string | 0): Walk => ({
  ...walk,
  key,
  path: [...walk.path, segment],
});

const isBooleanLiteral = (type: ts.Type) =>
  (type.flags & ts.TypeFlags.BooleanLiteral) !== 0;

const printUnion = (
  type: ts.UnionType,
  walk: Walk,
  optional: boolean,
): string => {
  const members = type.types.filter(
    (member) => !(optional && member.flags & ts.TypeFlags.Undefined),
  );
  const bothBooleans = members.filter(isBooleanLiteral).length === 2;
  const printed = [
    ...new Set([
      ...(bothBooleans ? ["boolean"] : []),
      ...members
        .filter((member) => !(bothBooleans && isBooleanLiteral(member)))
        .map((member) => print(member, walk)),
    ]),
  ];
  const union = printed.join(" | ");
  const literals = members.every(
    (member) => member.flags & ts.TypeFlags.StringLiteral,
  );
  return literals && printed.length >= ALIASED_MEMBERS
    ? aliasOf(walk.key, union)
    : union;
};

const printTuple = (type: ts.TypeReference, walk: Walk) => {
  const { elementFlags } = type.target as ts.TupleType;
  const elements = checker.getTypeArguments(type).map((element, index) => {
    const flags = elementFlags[index] ?? ts.ElementFlags.Required;
    const printed = print(element, step(walk, walk.key, 0));
    if (flags & ts.ElementFlags.Rest) {
      return `...(${printed})[]`;
    }
    return flags & ts.ElementFlags.Optional ? `(${printed})?` : printed;
  });
  const readonly = (type.target as ts.TupleType).readonly ? "readonly " : "";
  return `${readonly}[${elements.join(", ")}]`;
};

const printObject = (type: ts.Type, walk: Walk) => {
  if (type.getCallSignatures().length || type.getConstructSignatures().length) {
    unreadable.push(`${walk.path.join(".")}: ${checker.typeToString(type)}`);
    return "unknown";
  }
  const properties = checker.getPropertiesOfType(type).map((property) => {
    const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
    const value = checker.getTypeOfSymbol(property);
    const printed = print(
      value,
      step(walk, property.name, property.name),
      optional,
    );
    return `${quoteKey(property.name)}${optional ? "?" : ""}: ${printed}`;
  });
  const indexes = checker
    .getIndexInfosOfType(type)
    .map(
      (index) =>
        `[key: ${checker.typeToString(index.keyType)}]: ${print(index.type, step(walk, walk.key, 0))}`,
    );
  const members = [...properties, ...indexes];
  return members.length ? `{ ${members.join("; ")} }` : "{}";
};

function print(type: ts.Type, walk: Walk, optional = false): string {
  if (walk.path.length > DEPTH_LIMIT || walk.seen.has(type)) {
    unreadable.push(`${walk.path.join(".")}: recursive or too deep`);
    return "unknown";
  }
  if (type.flags & ts.TypeFlags.Boolean) {
    return "boolean";
  }
  if (type.isUnion()) {
    return printUnion(type, walk, optional);
  }
  if (isDate(type)) {
    walk.dates?.push(walk.path);
    return "Date";
  }
  if (isFile(type)) {
    return "File";
  }
  const seen = { ...walk, seen: new Set([...walk.seen, type]) };
  if (checker.isTupleType(type)) {
    return printTuple(type as ts.TypeReference, seen);
  }
  if (checker.isArrayType(type)) {
    const [item] = checker.getTypeArguments(type as ts.TypeReference);
    return item ? `(${print(item, step(seen, walk.key, 0))})[]` : "unknown[]";
  }
  if (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
    return printObject(type, seen);
  }
  const text = checker.typeToString(
    type,
    undefined,
    ts.TypeFormatFlags.NoTruncation,
  );
  if (!PLAIN.test(text)) {
    unreadable.push(`${walk.path.join(".")}: ${text}`);
    return "unknown";
  }
  return text;
}

const printRoutes = (file: string) => {
  const routes = program
    .getSourceFile(file)
    ?.statements.find(
      (statement): statement is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(statement) &&
        statement.name.text === "Routes",
    );
  if (!routes) {
    throw new Error(`${file} has no Routes interface`);
  }
  aliases = new Map();
  aliasNames = new Map();
  const datePaths: Record<string, Record<string, Path[]>> = {};
  const contract = checker
    .getPropertiesOfType(checker.getTypeAtLocation(routes))
    .map((route) => {
      const sections = checker.getTypeOfSymbol(route);
      const known = unreadable.length;
      const printed = SECTIONS.map((section) => {
        const symbol = sections.getProperty(section);
        if (!symbol) {
          throw new Error(`${route.name} has no ${section}`);
        }
        const dates: Path[] | undefined = REVIVED.has(section) ? [] : undefined;
        const text = print(checker.getTypeOfSymbol(symbol), {
          key: section,
          path: [],
          dates,
          seen: new Set(),
        });
        if (dates?.length) {
          datePaths[route.name] = {
            ...datePaths[route.name],
            [section]: dates,
          };
        }
        return `    ${section}: ${section === "query" && text === "{}" ? "never" : text};`;
      });
      unreadable.splice(
        known,
        unreadable.length,
        ...unreadable.slice(known).map((line) => `${route.name}.${line}`),
      );
      return `  ${route.name}: {\n${printed.join("\n")}\n  };`;
    });

  const uniquePaths = Object.fromEntries(
    Object.entries(datePaths).map(([route, sections]) => [
      route,
      Object.fromEntries(
        Object.entries(sections).map(([section, paths]) => [
          section,
          [
            ...new Map(
              paths.map((path) => [JSON.stringify(path), path]),
            ).values(),
          ],
        ]),
      ),
    ]),
  );

  return [
    ...[...aliases].map(([name, union]) => `export type ${name} = ${union};\n`),
    `export interface Contract {\n${contract.join("\n")}\n}\n`,
    `export const DATES = ${JSON.stringify(uniquePaths)} as const;\n`,
  ].join("\n");
};

const publicContract = printRoutes(ROUTES);

const printSignature = (name: string, signature: ts.Signature) => {
  const walk: Walk = {
    key: name,
    path: [name],
    dates: undefined,
    seen: new Set(),
  };
  if (signature.typeParameters?.length) {
    unreadable.push(`${name}: a generic function`);
  }
  const parameters = signature.getParameters().map((parameter) => {
    const declaration = parameter.valueDeclaration;
    const optional = Boolean(
      declaration &&
      ts.isParameter(declaration) &&
      (declaration.questionToken || declaration.initializer),
    );
    const printed = print(
      checker.getTypeOfSymbol(parameter),
      step(walk, parameter.name, parameter.name),
      optional,
    );
    return `${parameter.name}${optional ? "?" : ""}: ${printed}`;
  });
  const returned = print(
    signature.getReturnType(),
    step(walk, "return", "return"),
  );
  return `export declare function ${name}(${parameters.join(", ")}): ${returned};`;
};

const sharedModule = program.getSourceFile(SHARED);
const sharedSymbol = sharedModule && checker.getSymbolAtLocation(sharedModule);
if (!sharedSymbol) {
  throw new Error("src/shared.ts cannot be read");
}
const shared = checker.getExportsOfModule(sharedSymbol).flatMap((exported) => {
  const symbol =
    exported.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(exported)
      : exported;
  const { name } = exported;
  const walk: Walk = {
    key: name,
    path: [name],
    dates: undefined,
    seen: new Set(),
  };
  if (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
    return [
      `export type ${name} = ${print(checker.getDeclaredTypeOfSymbol(symbol), walk)};`,
    ];
  }
  const type = checker.getTypeOfSymbol(symbol);
  const signatures = type.getCallSignatures();
  return signatures.length
    ? signatures.map((signature) => printSignature(name, signature))
    : [`export declare const ${name}: ${print(type, walk)};`];
});

const sharedBody = shared.join("\n");
const aliased = [...aliases.keys()].filter((name) =>
  new RegExp(`\\b${name}\\b`, "u").test(sharedBody),
);
const sharedText = [
  ...(aliased.length
    ? [`import type { ${aliased.join(", ")} } from "./contract.gen.js";\n`]
    : []),
  `${sharedBody}\n`,
].join("\n");

const adminContract = printRoutes(ADMIN_ROUTES);

if (unreadable.length) {
  throw new Error(
    `These types cannot be written out:\n${unreadable.join("\n")}`,
  );
}

const written = [
  { output: OUTPUT, text: publicContract },
  { output: SHARED_OUTPUT, text: sharedText },
  { output: ADMIN_OUTPUT, text: adminContract },
];
await Promise.all(written.map(({ output, text }) => Bun.write(output, text)));
for (const { output, text } of written) {
  console.log(`${output}: ${text.length} bytes`);
}
