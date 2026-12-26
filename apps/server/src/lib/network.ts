export const networkOf = (ip: string) => {
  if (!ip.includes(":") || ip.includes(".")) {
    return ip;
  }
  const [head = "", tail] = ip.split("::");
  const groups = head ? head.split(":") : [];
  const ending = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - groups.length - ending.length;
  return [...groups, ...Array.from({ length: zeros }, () => "0"), ...ending]
    .slice(0, 4)
    .join(":");
};
