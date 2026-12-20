export const DOH_URL = "https://cloudflare-dns.com/dns-query";
const TIMEOUT_MS = 5000;
const TXT_TYPE = 16;

const NOERROR = 0;
const NXDOMAIN = 3;

interface DnsAnswer {
  Answer?: { data: string; type: number }[];
  Status: number;
}

const textOf = (data: string) =>
  [...data.matchAll(/"(?<part>(?:[^"\\]|\\.)*)"/gu)]
    .map(({ groups }) => groups?.part ?? "")
    .join("") || data;

export async function txtRecords(name: string): Promise<string[]> {
  const url = new URL(DOH_URL);
  url.search = new URLSearchParams({ name, type: "TXT" }).toString();
  const response = await fetch(url, {
    headers: { accept: "application/dns-json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text()}`);
  }
  const { Answer = [], Status } = (await response.json()) as DnsAnswer;
  if (Status !== NOERROR && Status !== NXDOMAIN) {
    throw new Error(`DNS status ${Status} for ${name}`);
  }
  return Answer.flatMap(({ type, data }) =>
    type === TXT_TYPE ? [textOf(data)] : [],
  );
}
