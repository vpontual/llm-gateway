import assert from "node:assert/strict";
import test from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pinnedEmbed, pinnedBody } from "../../src/proxy/pinned-embed";

const host = "fixture:11434", serverName = "fixture", digest = "f".repeat(64);
const route = { host, serverName, backendType: "ollama" as const, serverId: 7, reason: "pin" };
const headers = { "content-length": "80", expect: "pinned-embed-v1", "x-ollama-pin-server": serverName,
  "x-ollama-pin-host": host, "x-ollama-pin-model": "embed", "x-ollama-pin-digest": digest };

async function exercise(target: typeof route | null, loaded = digest, expect = headers.expect) {
  const events: unknown[] = [];
  const req = { method: "POST", url: "/api/embed", headers: { ...headers, expect } } as unknown as IncomingMessage;
  const res = { writeHead: (n: number) => events.push(n), end: () => {},
    writeContinue: () => events.push("continue") } as unknown as ServerResponse;
  await pinnedEmbed(req, res, async () => target, async (decision, model) => {
    events.push([decision, model, req.headers.expect]);
  }, async (url, init) => {
    events.push([url, init?.redirect]);
    return Response.json({models: [{name: "embed", digest: loaded}]});
  });
  return events;
}
test("no body invitation or fallback for a missing or mismatched pin", async () => {
  assert.deepEqual(await exercise(null), [503]);
  assert.deepEqual(await exercise({...route, host: "other"}), [503]);
  assert.deepEqual(await exercise({...route, serverName: "other"}), [503]);
  assert.deepEqual(await exercise(route, digest, "unknown"), [417]);
  assert.deepEqual(await exercise(route, "old"), [["http://fixture:11434/api/ps", "error"],503]);
});
test("only a matching resident digest unlocks dispatch to the checked route", async () => {
  assert.deepEqual(await exercise(route), [["http://fixture:11434/api/ps", "error"],"continue",[route,"embed",undefined]]);
});

test("a pin accepts only one model and finite batches of text without client overrides", () => {
  const body = {model:"embed", truncate:false, input:["hello"]};
  assert.equal(pinnedBody(body, "other"), null);
  assert.equal(pinnedBody({...body, input:[42]}, "embed"), null);
  assert.deepEqual(JSON.parse(pinnedBody({...body, name:"other", options:{}}, "embed")!.toString()), body);
});
