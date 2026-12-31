import { rm } from "node:fs/promises";

import { Glob } from "bun";
import ts from "typescript-5";

const ROOT = import.meta.dir;
const DIST = `${ROOT}/dist`;
const INTERNAL = [/@rechop\/server/u, /apps\/server/u, /\bmodules\/[a-z-]+\//u];
const GENERATED: Record<string, string> = {
  "src/shared.ts": `${ROOT}/contract/shared.gen.d.ts`,
};
const RELATIVE = /(?<quote>["'])(?<path>\.\.?\/[^"']+?)(?<!\.js)\k<quote>/gu;

await rm(DIST, { recursive: true, force: true });

const built = await Bun.build({
  entrypoints: [`${ROOT}/src/index.ts`, `${ROOT}/src/react.ts`],
  outdir: DIST,
  target: "browser",
  format: "esm",
  splitting: true,
  external: ["react"],
  minify: true,
  naming: { chunk: "[name]-[hash].js" },
});
const admin = await Bun.build({
  entrypoints: [`${ROOT}/src/admin.ts`],
  outdir: DIST,
  target: "node",
  format: "esm",
  minify: true,
});
if (!(built.success && admin.success)) {
  throw new AggregateError(
    [...built.logs, ...admin.logs],
    "The SDK does not build",
  );
}

const problems: string[] = [];
for await (const file of new Glob("src/*.ts").scan(ROOT)) {
  const path = `${ROOT}/${file}`;
  const declaration = `${DIST}/${file.slice("src/".length).replace(/\.ts$/u, ".d.ts")}`;
  const generated = GENERATED[file];
  if (generated) {
    await Bun.write(declaration, Bun.file(generated));
    continue;
  }
  const { outputText, diagnostics = [] } = ts.transpileDeclaration(
    await Bun.file(path).text(),
    {
      fileName: path,
      compilerOptions: { strict: true, module: ts.ModuleKind.ESNext },
      reportDiagnostics: true,
    },
  );
  for (const diagnostic of diagnostics) {
    problems.push(
      `${file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
    );
  }
  await Bun.write(
    declaration,
    outputText.replace(RELATIVE, "$<quote>$<path>.js$<quote>"),
  );
}

for await (const file of new Glob("**/*.{js,d.ts}").scan(DIST)) {
  const text = await Bun.file(`${DIST}/${file}`).text();
  for (const internal of INTERNAL.filter((pattern) => pattern.test(text))) {
    problems.push(`dist/${file} names the server: ${internal}`);
  }
}

const ADMIN_ONLY =
  /SITE_NOT_ACCEPTED|client_secret|auth\/oauth2|runs on your server only/u;
const shop = await Promise.all(built.outputs.map((output) => output.text()));
if (shop.some((text) => ADMIN_ONLY.test(text))) {
  problems.push("The admin entry leaked into a bundle a browser loads");
}

if (problems.length) {
  throw new Error(`The SDK cannot be published:\n${problems.join("\n")}`);
}

const sizes = await Promise.all(
  [...built.outputs, ...admin.outputs].map(async (output) => {
    const bytes = new Uint8Array(await output.arrayBuffer());
    return `${output.path.slice(ROOT.length + 1)}: ${bytes.byteLength} bytes, ${Bun.gzipSync(bytes).byteLength} gzipped`;
  }),
);
console.log(sizes.join("\n"));
