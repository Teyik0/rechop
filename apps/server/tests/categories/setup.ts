import { expect } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@spice-world/server/modules/categories";
import { inArray } from "drizzle-orm";

import { imageDeletionTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSessionCookie,
  expireCdnCopies,
  mockUtapi,
  waitFor,
} from "../utils/helper";

const { db } = testDb;

export const filePath1 = `${import.meta.dir}/../public/cumin.webp`;
export const filePath2 = `${import.meta.dir}/../public/curcuma.jpg`;

export const uploads = await mockUtapi();
export const api = treaty(categoryRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

export const queuedImages = (keys: string[]) =>
  db
    .select({
      fileKey: imageDeletionTable.fileKey,
      attempts: imageDeletionTable.attempts,
    })
    .from(imageDeletionTable)
    .where(inArray(imageDeletionTable.fileKey, keys))
    .orderBy(imageDeletionTable.fileKey);

/** Each try sends a request to trigger the cleanup: it is skipped while another one runs. */
export const expectDequeued = async (keys: string[]) => {
  await expireCdnCopies(testDb, keys);
  await waitFor(async () => {
    await api.categories({ id: Bun.randomUUIDv7() }).delete();
    expect(await queuedImages(keys)).toEqual([]);
  });
};

export const expectDeleted = async (keys: string[]) => {
  await expectDequeued(keys);
  const deleted = uploads.deleteFiles.mock.calls
    .flat(2)
    .filter((key) => keys.includes(key as string));
  expect(deleted.sort()).toEqual([...keys].sort()); // each key exactly once
};

export const expectPreserved = async (keys: string[]) => {
  expect(await queuedImages(keys)).toEqual([]);
  expect(
    uploads.deleteFiles.mock.calls
      .flat(2)
      .filter((key) => keys.includes(key as string)),
  ).toEqual([]);
};
