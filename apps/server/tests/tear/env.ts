const envFile = Bun.file(new URL("../../.env", import.meta.url));
if (await envFile.exists()) {
  const text = await envFile.text();
  for (const line of text.split("\n")) {
    const match = /^(?:export\s+)?(?<key>[A-Z0-9_]+)=(?<raw>.*)$/u.exec(
      line.trim(),
    );
    const key = match?.groups?.key;
    const raw = match?.groups?.raw;
    if (key === undefined || raw === undefined) {
      continue;
    }
    if (Bun.env[key] === undefined) {
      Bun.env[key] = raw.replace(
        /^(?<quote>['"])(?<value>.*)\k<quote>$/u,
        "$<value>",
      );
    }
  }
}
