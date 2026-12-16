import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { test } from "vite-plus/test";
import { ignoreAbortedRequest } from "../src/dev/quiet-aborted-requests.js";

function connectionReset(): Error {
  return Object.assign(new Error("aborted"), { code: "ECONNRESET" });
}

function exchange(clientGone: boolean) {
  const req = new IncomingMessage(new Socket());
  if (clientGone) req.destroy();
  const res = new ServerResponse(req);
  const passedOn: unknown[] = [];
  return {
    req,
    res,
    passedOn,
    next: (error?: unknown) => passedOn.push(error),
  };
}

test("a request the client abandoned ends without reaching Vite's error overlay", () => {
  const { req, res, passedOn, next } = exchange(true);
  ignoreAbortedRequest(connectionReset(), req, res, next);
  assert.deepEqual(passedOn, []);
  assert.equal(res.destroyed, true);
});

test("other errors, and resets on a live request, still reach the overlay", () => {
  const failure = new Error("loader failed");
  const reset = connectionReset();
  const gone = exchange(true);
  ignoreAbortedRequest(failure, gone.req, gone.res, gone.next);
  const live = exchange(false);
  ignoreAbortedRequest(reset, live.req, live.res, live.next);
  assert.deepEqual([gone.passedOn, live.passedOn], [[failure], [reset]]);
});
