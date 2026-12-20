const DOH_URL = "https://cloudflare-dns.com/dns-query";
const TIMEOUT_MS = 5000;
const TXT_TYPE = 16;

interface DnsAnswer {
  Answer?: { data: string; type: number }[];
}

const textOf = (data: string) =>
  [...data.matchAll(/"(?<part>(?:[^"\\]|\\.)*)"/gu)]
    .map(({ groups }) => groups?.part ?? "")
    .join("") || data;

export const publicDns = {
  async txt(name: string): Promise<string[]> {
    const url = new URL(DOH_URL);
    url.search = new URLSearchParams({ name, type: "TXT" }).toString();
    const response = await fetch(url, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${await response.text()}`);
    }
    const { Answer = [] } = (await response.json()) as DnsAnswer;
    return Answer.flatMap(({ type, data }) =>
      type === TXT_TYPE ? [textOf(data)] : [],
    );
  },
};
