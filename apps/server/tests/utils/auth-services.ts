export const COMPROMISED_PASSWORD = "compromised-password-42";

export const UNREACHABLE_DOMAIN = "unreachable.example.com";

export const sentEmails: { to: string[]; subject: string; html: string }[] = [];

const sha1 = (text: string) =>
  new Bun.CryptoHasher("sha1").update(text).digest("hex").toUpperCase();

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === "api.pwnedpasswords.com") {
      const hash = sha1(COMPROMISED_PASSWORD);
      return new Response(
        url.pathname === `/range/${hash.slice(0, 5)}`
          ? `${hash.slice(5)}:42`
          : "",
      );
    }
    if (url.host === "api.resend.com" && url.pathname === "/emails") {
      const sent = JSON.parse(String(init?.body));
      if (sent.to[0].endsWith(`@${UNREACHABLE_DOMAIN}`)) {
        return Response.json({ message: "Down" }, { status: 500 });
      }
      sentEmails.push(sent);
      return Response.json({ id: crypto.randomUUID() });
    }
    return await realFetch(input, init);
  },
  realFetch,
);

export const lastEmailTo = (email: string) =>
  sentEmails.findLast(({ to }) => to.includes(email));
