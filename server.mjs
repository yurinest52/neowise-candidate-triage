import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const utf8 = new TextDecoder("utf-8", { fatal: true });
const topics = new Set(["delivery", "pricing", "other"]);
const manualReview = { status: "manual_review", topic: null, draft: null };

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readText(request) {
  const body = await buffer(request);
  let input;
  try {
    input = JSON.parse(utf8.decode(body));
  } catch {
    return null;
  }
  return typeof input?.text === "string" ? input.text.trim() : null;
}

async function triage(text) {
  let result;
  try {
    const output = await classify(text, { signal: AbortSignal.timeout(300) });
    result = JSON.parse(output);
  } catch {
    return manualReview;
  }

  const { topic, draft } = result ?? {};
  if (!topics.has(topic) || typeof draft !== "string" || !draft.trim()) {
    return manualReview;
  }
  return { status: "ready", topic, draft };
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    const text = await readText(request);
    if (!text) return json(response, 400, { status: "invalid_input" });
    json(response, 200, await triage(text));
  } catch {
    json(response, 500, { status: "server_error" });
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
