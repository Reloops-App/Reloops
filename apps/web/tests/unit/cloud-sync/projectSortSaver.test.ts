import assert from "node:assert/strict";
import { test } from "vitest";

import { createProjectSortSaver } from "@/lib/projectSortSaver";

const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeSend() {
  const calls: { args: string[]; resolve: () => void; reject: () => void }[] = [];
  const send = (id: string, key: string, dir: string) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ args: [id, key, dir], resolve, reject: () => reject(new Error("403")) });
    });
  return { calls, send };
}

test("opening the page (remembered sort) never saves; StrictMode re-run doesn't either", async () => {
  const { calls, send } = fakeSend();
  const saver = createProjectSortSaver(send);
  saver.observe("p1", "name", "desc");
  saver.observe("p1", "name", "desc");
  await tick();
  assert.equal(calls.length, 0);
});

test("a choice is sent at once, no wait", () => {
  const { calls, send } = fakeSend();
  const saver = createProjectSortSaver(send);
  saver.observe("p1", "none", "desc");
  saver.observe("p1", "name", "asc");
  assert.deepEqual(calls.map((c) => c.args), [["p1", "name", "asc"]]);
});

test("choices made during a slow save fold into one save of the latest", async () => {
  const { calls, send } = fakeSend();
  const saver = createProjectSortSaver(send);
  saver.observe("p1", "none", "desc");
  saver.observe("p1", "name", "asc");
  saver.observe("p1", "name", "desc");
  saver.observe("p1", "sizeBytes", "desc");
  saver.observe("p1", "createdAt", "asc");
  assert.equal(calls.length, 1);
  calls[0].resolve();
  await tick();
  assert.deepEqual(calls.map((c) => c.args), [["p1", "name", "asc"], ["p1", "createdAt", "asc"]]);
  calls[1].resolve();
  await tick();
  assert.equal(calls.length, 2);
});

test("going back to the saved sort while a save runs sends nothing extra", async () => {
  const { calls, send } = fakeSend();
  const saver = createProjectSortSaver(send);
  saver.observe("p1", "none", "desc");
  saver.observe("p1", "name", "asc");
  saver.observe("p1", "name", "desc");
  saver.observe("p1", "name", "asc");
  calls[0].resolve();
  await tick();
  assert.equal(calls.length, 1);
});

test("a failed save isn't retried on its own, but picking it again later sends it", async () => {
  const { calls, send } = fakeSend();
  const saver = createProjectSortSaver(send);
  saver.observe("p1", "none", "desc");
  saver.observe("p1", "name", "asc");
  calls[0].reject();
  await tick();
  await tick();
  assert.equal(calls.length, 1);
  // Back to what the server still has: nothing to send. Then the failed pick again: sent.
  saver.observe("p1", "none", "desc");
  assert.equal(calls.length, 1);
  saver.observe("p1", "name", "asc");
  assert.deepEqual(calls.map((c) => c.args), [["p1", "name", "asc"], ["p1", "name", "asc"]]);
});

test("moving to another project treats its first sort as remembered, not a choice", async () => {
  const { calls, send } = fakeSend();
  const saver = createProjectSortSaver(send);
  saver.observe("p1", "none", "desc");
  saver.observe("p2", "name", "asc");
  await tick();
  assert.equal(calls.length, 0);
  saver.observe("p2", "name", "desc");
  assert.deepEqual(calls[0].args, ["p2", "name", "desc"]);
});
