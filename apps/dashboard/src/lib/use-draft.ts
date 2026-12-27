import {
  MAX_CHAT_FILES_BYTES,
  MAX_CHAT_PHOTOS,
  MAX_MESSAGE_PHOTOS,
} from "@rechop/server/modules/mcp/constants";
import type { UIMessage } from "@tanstack/ai/client";
import { useRef, useState } from "react";

import { m } from "../paraglide/messages";
import { kindOf, readAll } from "./chat-attachments";
import type { Draft } from "./chat-draft";
import { EMPTY_DRAFT, redoable } from "./chat-draft";
import { filesOf, textBytes } from "./chat-files";
import type { Outgoing } from "./chat-outbox";
import { photosOf } from "./chat-photos";

const noRoom = (sent: number) =>
  MAX_CHAT_PHOTOS - sent < MAX_MESSAGE_PHOTOS
    ? m.chat_photos_conversation_full({ max: MAX_CHAT_PHOTOS })
    : m.chat_photos_message_full({ max: MAX_MESSAGE_PHOTOS });

const countPhotos = (drafts: Pick<Draft, "photos">[]) =>
  drafts.flatMap(({ photos }) => photos).length;

export function useDraft(messages: readonly UIMessage[], waiting: Outgoing[]) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [edited, setEdited] = useState<{ id: string; previous: Draft } | null>(
    null,
  );
  const [problem, setProblem] = useState<string>();
  const [reading, setReading] = useState(false);
  const drafted = useRef(0);
  const kept = [
    ...messages.map((message) => ({
      files: filesOf(message),
      key: message.id,
      photos: photosOf(message),
    })),
    ...waiting,
  ];
  const editedAt = kept.findIndex(({ key }) => key === edited?.id);
  const from = countPhotos(editedAt === -1 ? kept : kept.slice(0, editedAt));
  const others = [
    ...kept.filter(({ key }) => key !== edited?.id),
    edited?.previous ?? EMPTY_DRAFT,
  ];
  const elsewhere = countPhotos(others);
  const room = Math.min(
    MAX_MESSAGE_PHOTOS,
    Math.max(0, MAX_CHAT_PHOTOS - elsewhere),
  );

  const load = (loaded: Draft) => {
    drafted.current += 1;
    setDraft(loaded);
    setProblem(undefined);
  };

  const attach = async (picked: File[]) => {
    if (picked.length === 0) {
      return;
    }
    if (reading) {
      setProblem(m.chat_files_wait());
      return;
    }
    if (picked.some((file) => !kindOf(file))) {
      setProblem(m.chat_files_only());
      return;
    }
    const images = picked.filter((file) => kindOf(file) === "photo").length;
    const photosLeft = room - draft.photos.length - images;
    if (images > 0 && photosLeft < 0) {
      setProblem(noRoom(elsewhere));
      return;
    }
    setProblem(undefined);
    setReading(true);
    const reader = drafted.current;
    const held = [...others, draft].flatMap(({ files }) => files);
    const read = await readAll(picked, {
      bytes: MAX_CHAT_FILES_BYTES - textBytes(held),
      photos: Math.max(0, photosLeft),
    });
    setReading(false);
    if (reader !== drafted.current) {
      return;
    }
    setDraft((current) => ({
      ...current,
      files: [...current.files, ...read.files],
      photos: [...current.photos, ...read.photos],
    }));
    setProblem(
      (refused) =>
        [read.problem, refused].filter(Boolean).join(" ") || undefined,
    );
  };

  const cancel = () => {
    if (edited) {
      load(edited.previous);
      setEdited(null);
    }
  };

  return {
    attach,
    cancel,
    draft,
    edited,
    from,
    problem,
    reading,
    replaces:
      edited && redoable(messages) === edited.id ? edited.id : undefined,
    edit: (id: string, loaded: Draft) => {
      setEdited({ id, previous: draft });
      load(loaded);
    },
    remove: (removed: string) => {
      setProblem(undefined);
      setDraft((current) => ({
        ...current,
        files: current.files.filter(({ key }) => key !== removed),
        photos: current.photos.filter(({ key }) => key !== removed),
      }));
    },
    reset: () => {
      load(edited?.previous ?? EMPTY_DRAFT);
      setEdited(null);
    },
    write: (text: string) => setDraft((current) => ({ ...current, text })),
  };
}
