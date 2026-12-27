import { HTTPError } from "elysia";

export class InvalidImage extends HTTPError.id("INVALID_IMAGE", "Bad Request") {
  readonly file: string;

  constructor(name: string) {
    super(
      `${name} cannot be decoded: send a JPEG, PNG or WebP of up to 50 megapixels, 20,000 pixels a side at most`,
    );
    this.file = name;
  }

  override extension() {
    return { file: this.file };
  }
}

export class ImageUrlUnreachable extends HTTPError.id(
  "IMAGE_URL_UNREACHABLE",
  "Unprocessable Content",
) {
  readonly urls: string[];

  constructor(urls: string[]) {
    super(
      `Nothing was saved: no image could be read from ${urls.join(", ")}. Each address must be public, start with https:// and return a JPEG, PNG or WebP of up to 7 MB and 50 megapixels within 10 seconds, without signing in.`,
    );
    this.urls = urls;
  }

  override extension() {
    return { field: "images", details: { urls: this.urls } };
  }
}

export class ImageUrlLimitReached extends HTTPError.id(
  "IMAGE_URL_LIMIT_REACHED",
  "Too Many Requests",
) {
  readonly resetAt: Date;

  constructor(max: number, resetAt: Date) {
    super(
      `Nothing was saved: your team can import ${max} images by address an hour. Retry after ${resetAt.toISOString()}, or send the files.`,
    );
    this.resetAt = resetAt;
  }

  override extension() {
    return { resetAt: this.resetAt.toISOString() };
  }
}

export class UploadFailed extends HTTPError.id(
  "UPLOAD_FAILED",
  "Service Unavailable",
) {
  override readonly detail = "Image upload failed";
}

export class VersionConflict extends HTTPError.id(
  "VERSION_CONFLICT",
  "Conflict",
) {
  readonly version: number;

  constructor(resource: string, sent: number, current: number) {
    super(
      `Sent version ${sent}, but the ${resource} is at version ${current}: someone changed it. Read it again, then resend it with version ${current}.`,
    );
    this.version = current;
  }

  override extension() {
    return { version: this.version };
  }
}

export class CatalogBusy extends HTTPError.id("CATALOG_BUSY", "Conflict") {
  override readonly detail =
    "The catalog kept changing while this write was saved. Send it again.";
}

export const unresolved = <const Code extends string>(code: Code) =>
  class extends HTTPError.id(code, "Unprocessable Content") {
    readonly field: string;
    readonly ids?: string[];
    readonly locales?: string[];

    constructor(
      field: string,
      detail: string,
      { ids, locales }: { ids?: string[]; locales?: string[] } = {},
    ) {
      super(detail);
      this.field = field;
      this.ids = ids;
      this.locales = locales;
    }

    override extension() {
      return {
        field: this.field,
        ...(this.ids && { ids: this.ids }),
        ...(this.locales && { locales: this.locales }),
      };
    }
  };

export interface PatchProblem {
  code: string;
  detail: string;
  field: string;
  ids?: string[];
  locales?: string[];
}

interface Unresolved extends Error {
  readonly code?: string;
  readonly detail?: string;
  readonly field: string;
  readonly ids?: string[];
  readonly locales?: string[];
  readonly status: 422;
}

export class PatchRejected extends HTTPError.id(
  "PATCH_REJECTED",
  "Unprocessable Content",
) {
  readonly problems: PatchProblem[];

  constructor(problems: Unresolved[]) {
    super(
      `Nothing was saved: the request has ${problems.length} ${problems.length === 1 ? "problem" : "problems"}. Fix each one listed in details.problems, then send it again.`,
    );
    this.problems = problems.map(
      ({ code = "INVALID", detail, field, ids, locales, message }) => ({
        field,
        code,
        detail: detail ?? message,
        ...(ids && { ids }),
        ...(locales && { locales }),
      }),
    );
  }

  override extension() {
    return { details: { problems: this.problems } };
  }
}

type Reviewed = Unresolved | (Error & { readonly status: 400 | 409 });

export function patchProblem<P extends Reviewed>(
  problems: [P, ...P[]],
): PatchRejected | Exclude<P, Unresolved>;
export function patchProblem<P extends Reviewed>(
  problems: P[],
): PatchRejected | Exclude<P, Unresolved> | undefined;
export function patchProblem<P extends Reviewed>(problems: P[]) {
  const unresolvedProblems = problems.filter(
    (problem): problem is Extract<P, Unresolved> => problem.status === 422,
  );
  return unresolvedProblems.length
    ? new PatchRejected(unresolvedProblems)
    : problems[0];
}
