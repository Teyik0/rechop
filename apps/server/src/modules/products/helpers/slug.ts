export const slugOf = (name: string) =>
  name.toLowerCase().replace(/\s+/gu, "-");
