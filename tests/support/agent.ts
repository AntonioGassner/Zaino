import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { APIRequestContext } from "@playwright/test";
import type { App } from "./app.ts";
import { expect, openForm, redPhoto } from "./test.ts";

/** Connects an agent as the person with direct requests, and returns the key that the app shows once. */
export async function agentKey(person: APIRequestContext) {
  const form = { ...(await openForm(person, "/agents")), name: "Example agent" };
  const connected = await person.post("/agents", { form });
  expect(connected.status()).toBe(200);
  return (await connected.text()).match(/<code>([\da-f-]{72})<\/code>/)![1];
}

/** Connects a real MCP client with this key. */
export async function openClient(app: Pick<App, "url">, key: string) {
  const client = new Client({ name: "example-agent", version: "1.0.0" });
  const requestInit = { headers: { authorization: `Bearer ${key}` } };
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", app.url), { requestInit }));
  return client;
}

export const clientOf = async (app: Pick<App, "url">, person: APIRequestContext) => openClient(app, await agentKey(person));

/** The identifier in the path of a record, as agents use it. */
export const idOf = (path: string) => path.split("/").at(-1)!;

/** What the tool answers when it does what was asked. */
export async function use(agent: Client, tool: string, input: Record<string, unknown> = {}) {
  const { text, isError } = await callTool(agent, tool, input);
  expect(isError, text).toBe(false);
  return JSON.parse(text);
}

/** What the tool answers when it refuses. */
export async function refusal(agent: Client, tool: string, input: Record<string, unknown> = {}) {
  const { text, isError } = await callTool(agent, tool, input);
  expect(isError, `${tool}: ${text}`).toBe(true);
  return text;
}

const photoTools = { read_photo: "item", read_borrowed_photo: "loan", read_stored_photo: "deposit" };

/** The photo of an item, of gear that the agent's person has borrowed, or of gear in a stash. */
export async function readPhoto(agent: Client, id: string, tool: keyof typeof photoTools = "read_photo") {
  const { content } = await agent.callTool({ name: tool, arguments: { [photoTools[tool]]: id } });
  const [answer] = content;
  if (answer.type !== "image") throw new Error(JSON.stringify(answer));
  expect(answer.mimeType).toBe("image/jpeg");
  return Buffer.from(answer.data, "base64");
}

interface Records {
  space: string;
  /** Holds more than one piece. */
  item: string;
  kit: string;
  note: string;
}

/** Every way to read or change these records as someone who manages them, without what needs a confirmation. */
export function recordCalls({ space, item, kit, note }: Records, version = ""): [tool: string, input: Record<string, unknown>][] {
  const jpeg = redPhoto.buffer.toString("base64");
  return [
    ...["list_items", "list_lent", "list_kits", "list_notes"].map((tool): [string, Record<string, unknown>] => [tool, { space }]),
    ["read_item", { item }],
    ["read_photo", { item }],
    ["read_kit", { kit }],
    ["add_item", { space, name: "Taken" }],
    ["update_item", { item, version, name: "Taken" }],
    ["set_photo", { item, version, jpeg }],
    ["change_condition", { item, version, condition: "broken" }],
    ["confirm_sighting", { item, version }],
    ["split_item", { item, version, pieces: 1 }],
    ["lend_item", { item, version, pieces: 1, name: "Taken" }],
    ["add_kit", { space, name: "Taken", items: [item] }],
    ["update_kit", { kit, version, name: "Taken", items: [] }],
    ["add_note", { space, lender: "Taken", gear: "Taken" }],
    ["update_note", { note, version, lender: "Taken", gear: "Taken" }],
  ];
}

async function callTool(agent: Client, name: string, input: Record<string, unknown>) {
  const { content, isError = false } = await agent.callTool({ name, arguments: input });
  const [answer] = content;
  if (answer.type !== "text") throw new Error(`${name} answered with ${answer.type}`);
  return { text: answer.text, isError };
}

/** Where the forms on the person's page of agents lead, one for each request that waits. */
export async function openRequests(person: APIRequestContext) {
  const page = await (await person.get("/agents")).text();
  return [...page.matchAll(/action="(\/agents\/requests\/[^"]+)\/confirm"/g)].map(([, path]) => path);
}
