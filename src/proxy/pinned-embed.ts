import type { IncomingMessage, ServerResponse } from "node:http";
import type { RouteDecision } from "./router";

type Resolve = (name: string, model: string) => Promise<RouteDecision | null>;

/** Only this handshake can authorize sending a pinned embedding payload.
 * A generic HTTP server rejects the unknown Expect token with 417. */
export async function pinnedEmbed(
  req: IncomingMessage, res: ServerResponse, resolve: Resolve,
  dispatch: (route: RouteDecision, model: string) => Promise<void>,
  inspect = fetch,
) {
  const reject = (status: number) => {
    if (!res.headersSent) res.writeHead(status, { connection: "close" });
    res.end();
  };
  const h = req.headers;
  const name = h["x-ollama-pin-server"], host = h["x-ollama-pin-host"];
  const model = h["x-ollama-pin-model"], digest = h["x-ollama-pin-digest"];
  const length = Number(h["content-length"]);
  if (!Number.isSafeInteger(length) || length <= 0 || length > 262144 || h["transfer-encoding"] ||
      req.method !== "POST" || req.url !== "/api/embed" || h.expect !== "pinned-embed-v1" ||
      typeof name !== "string" || !name.trim() || typeof host !== "string" || !host ||
      typeof model !== "string" || !model || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
    return reject(417);
  }
  try {
    const route = await resolve(name, model);
    if (!route || route.backendType !== "ollama" || route.serverName !== name || route.host !== host)
      return reject(503);
    // Only the configured route supplies the target. Do not follow redirects.
    const ps = await inspect("http://" + route.host + "/api/ps", {
      redirect: "error", signal: AbortSignal.timeout(1500),
    });
    if (!ps.ok) return reject(503);
    const data = await ps.json();
    if (!data.models?.some((m: { name: string; digest: string }) => m.name === model && m.digest === digest))
      return reject(503);
    if (req.destroyed || res.destroyed) return;
    delete h.expect;
    res.writeContinue();
    await dispatch(route, model);
  } catch {
    reject(503);
  }
}

export function pinnedBody(body: Record<string, unknown> | null, model: string) {
  if (body?.model !== model || body.truncate !== false || !Array.isArray(body.input) ||
      !body.input.length || body.input.length > 128 || !body.input.every(v => typeof v === "string")) return null;
  return Buffer.from(JSON.stringify({ model, input: body.input, truncate: false }));
}
