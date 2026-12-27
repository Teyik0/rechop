const LISTS_OF_BUYERS = /(?<list>\/(?:customers|orders))\/.*$/u;

export const pageOf = (pathname: string) =>
  pathname.replace(LISTS_OF_BUYERS, "$<list>");
