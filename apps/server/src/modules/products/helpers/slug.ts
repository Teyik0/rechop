const SEPARATORS = /[\s'.-]+/gu;
const LAST_HYPHEN = /-$/u;

export const slugOf = (name: string) =>
  name.toLowerCase().replace(SEPARATORS, "-").replace(LAST_HYPHEN, "");
