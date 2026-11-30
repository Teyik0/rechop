const MANIFEST_TYPES = [
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
const LINK_URL = /<(?<url>[^>]+)>/u;

const call = async (url: string, method = "GET") => {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${Bun.env.VERCEL_API_TOKEN}`,
      Accept: MANIFEST_TYPES,
    },
  });
  const goneMeanwhile = method !== "GET" && res.status === 404;
  if (!(res.ok || goneMeanwhile)) {
    throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  }
  return res;
};

const api = async (path: string) =>
  await (await call(`https://api.vercel.com${path}`)).json();

const projectId = Bun.env.VERCEL_SERVER_PROJECT_ID;
const project = await api(`/v9/projects/${projectId}`);
const team = await api(`/v2/teams/${project.accountId}`);

const registry = `https://vcr.vercel.com/v2/${team.slug}/${project.name}/dockerfile`;
const listTags = async (url: URL): Promise<string[]> => {
  url.searchParams.set("teamId", team.id);
  const res = await call(url.href);
  const { tags } = (await res.json()) as { tags: string[] | null };
  const next = res.headers.get("link")?.match(LINK_URL)?.groups?.url;
  return [
    ...(tags ?? []),
    ...(next ? await listTags(new URL(next, registry)) : []),
  ];
};
const tags = await listTags(new URL(`${registry}/tags/list`));

const liveDeployments = async (
  until?: number,
): Promise<{ meta?: { githubCommitSha?: string } }[]> => {
  const page = await api(
    `/v6/deployments?teamId=${team.id}&projectId=${projectId}&state=READY,BUILDING,QUEUED,INITIALIZING&limit=100${until ? `&until=${until}` : ""}`,
  );
  return page.pagination.next
    ? [...page.deployments, ...(await liveDeployments(page.pagination.next))]
    : page.deployments;
};
const live = new Set(
  (await liveDeployments()).map(({ meta }) =>
    meta?.githubCommitSha?.slice(0, 12),
  ),
);

const query = `teamId=${team.id}`;
const digests = (
  await Promise.all(
    tags.map(
      async (tag) =>
        [
          tag,
          (
            await call(`${registry}/manifests/${tag}?${query}`, "HEAD")
          ).headers.get("docker-content-digest"),
        ] as const,
    ),
  )
).filter((entry): entry is [string, string] => entry[1] !== null);
const kept = new Set(
  digests.filter(([tag]) => live.has(tag)).map(([, digest]) => digest),
);
if (digests.length && !kept.size) {
  throw new Error(
    `No registry tag matches a live deployment of ${project.name}: refusing to delete every image`,
  );
}
const stale = new Set(
  digests.map(([, digest]) => digest).filter((d) => !kept.has(d)),
);
await Promise.all(
  [...stale].map((digest) =>
    call(`${registry}/manifests/${digest}?${query}`, "DELETE"),
  ),
);
console.info(`Kept ${kept.size} server images, deleted ${stale.size}`);
