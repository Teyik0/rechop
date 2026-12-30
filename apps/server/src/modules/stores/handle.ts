const MAX_HANDLE = 63;

export const handleOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, MAX_HANDLE)
    .replace(/^-+|-+$/gu, "");
