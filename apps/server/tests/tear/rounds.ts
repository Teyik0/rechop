import { assert } from "@anomaly/tear/mbt";

import type { Outcome } from "./invariants";
import { codeOf } from "./invariants";

export interface Round<Reply, Before = null> {
  before: Before | null;
  replies: Reply[];
  step: number;
}

export const newRound = <Reply, Before = null>(): Round<Reply, Before> => ({
  before: null,
  replies: [],
  step: 0,
});

export const startRound = <Reply, Before>(
  w: { state: { round: Round<Reply, Before> }; step: number },
  before: Before,
) => {
  if (w.state.round.step !== w.step) {
    w.state.round = { before, replies: [], step: w.step };
  }
};

export const roundOf = <Reply extends { op: string }, Before>(w: {
  state: {
    round: { before: Before; replies: readonly Reply[]; step: number };
  };
  step: number;
}) => {
  const { before, replies: all, step } = w.state.round;
  const live = step === w.step;
  const replies = live ? all : [];
  return {
    before: live ? before : null,
    replies,
    of: (...ops: Reply["op"][]) => replies.filter(({ op }) => ops.includes(op)),
  };
};

export interface WriteReply<Op extends string = string> extends Outcome {
  op: Op;
  sent: number | null;
  version: number | null;
}

export const replyOf = <Op extends string>(
  op: Op,
  { error, status }: { error: { value: unknown } | null; status: number },
  version: number | null = null,
  sent: number | null = null,
): WriteReply<Op> => ({ op, status, code: codeOf(error), version, sent });

export const assertWrite = <Op extends string>(
  r: WriteReply<Op>,
  refusals: Partial<Record<Op, readonly string[]>>,
) => {
  const done = r.status !== null && r.status < 300;
  assert(
    done
      ? r.sent === null || r.version === r.sent + 1
      : (refusals[r.op] ?? []).includes(r.code ?? ""),
    `${r.op}-outcome`,
    JSON.stringify(r),
  );
};

export const watchOverlap = () => {
  const calls = { open: 0, sent: 0 };
  return async <T>(send: () => PromiseLike<T>, after = 0) => {
    await Bun.sleep(after);
    const met = calls.open > 0;
    calls.sent += 1;
    calls.open += 1;
    const { sent } = calls;
    try {
      const done = await send();
      return { done, raced: met || calls.sent !== sent };
    } finally {
      calls.open -= 1;
    }
  };
};
