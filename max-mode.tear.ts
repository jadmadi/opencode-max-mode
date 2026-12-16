// /max stores a per-session default; best_of_n uses it when the tool input
// omits a valid count and always returns the judge's pick.
import { mock } from "bun:test";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

mock.module("@opencode/plugin", () => ({
  Plugin: { define: <T>(value: T): T => value },
}));
const plugin = (await import("./max-mode.ts")).default;

type Act =
  | { op: "max"; text: string }
  | { op: "run"; candidates?: number };
type Reply =
  | { ok: true; content?: string; calls?: number }
  | { ok: false; error: string };
interface Snap { stored?: number }
interface State { stored?: number }

const maxHost = host<{ store: Map<string, unknown>; tools: any[]; commands: any[] }, Act, Reply, Snap>({
  async open() {
    const store = new Map<string, unknown>();
    const tools: any[] = [];
    const commands: any[] = [];
    let calls = 0;
    const ctx: any = {
      storage: {
        get: async (key: string) => {
          await Promise.resolve();
          return store.get(key);
        },
        set: async (key: string, value: unknown) => {
          await Promise.resolve();
          store.set(key, structuredClone(value));
        },
        remove: async (key: string) => void store.delete(key),
      },
      session: { get: async () => ({ model: { providerID: "p", id: "m" } }) },
      experimental: {
        generate: {
          text: async ({ prompt }: any) => {
            if (String(prompt).includes("Pick the best answer")) {
              return { text: "WINNER: 1\nREASON: first" };
            }
            calls += 1;
            return { text: `answer ${calls}` };
          },
        },
      },
      tool: { transform: (cb: any) => cb({ add: (definition: any) => tools.push(definition) }) },
      command: { transform: (cb: any) => cb({ add: (definition: any) => commands.push(definition) }) },
    };
    await (plugin as any).setup(ctx);
    return { store, tools, commands, reset: () => (calls = 0), calls: () => calls } as any;
  },
  async act(app, action) {
    if (action.op === "max") {
      const command = app.commands.find((entry: any) => entry.name === "max");
      try {
        await command.execute({ sessionID: "ses_1", prompt: { text: action.text } });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    }
    app.reset();
    const tool = app.tools.find((entry: any) => entry.name === "best_of_n");
    const input: any = { prompt: "Q" };
    if (action.candidates !== undefined) input.candidates = action.candidates;
    try {
      const result = await tool.execute(input, { sessionID: "ses_1" });
      return { ok: true, content: result.content, calls: app.calls() };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  },
  observe(app) {
    const value = app.store.get("max-mode/ses_1");
    return typeof value === "number" ? { stored: value } : {};
  },
});

export default test<Act, State, { max: typeof maxHost }>({
  id: "max-mode-default",
  description: "/max default and best_of_n candidate count agree",
  maxSteps: 10,
  hosts: { max: maxHost },
  state: () => ({}),
  choices(w) {
    return [
      choice<Act>({ op: "max", text: "2" }, 2),
      choice<Act>({ op: "max", text: "4" }, 2),
      choice<Act>({ op: "max", text: "off" }),
      choice<Act>({ op: "max", text: "bad" }),
      choice<Act>({ op: "max", text: "status" }),
      choice<Act>({ op: "run" }, 2),
      choice<Act>({ op: "run", candidates: 3 }),
      choice<Act>({ op: "run", candidates: 99 }),
    ];
  },
  act(w, a) {
    w.hosts.max.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as Reply;
    if (sent.action.op === "max") {
      const text = sent.action.text;
      if (text === "2" || text === "4") {
        assert(r.ok, "valid-max-accepted", "valid /max was rejected");
        w.state.stored = Number(text);
      } else if (text === "off") {
        assert(r.ok, "off-accepted", "valid /max off was rejected");
        w.state.stored = undefined;
      } else {
        assert(!r.ok, "invalid-max-rejected", "invalid /max was accepted");
      }
      return;
    }
    assert(r.ok, "run-ok", r.ok ? "" : r.error);
    if (!r.ok) return;
    assert(r.content === "answer 1", "judge-winner", `got ${r.content}`);
    const wanted = sent.action.candidates === 3 ? 3 : sent.action.candidates === 99 ? (w.state.stored ?? 3) : (w.state.stored ?? 3);
    assert(r.calls === wanted, "candidate-count", `expected ${wanted} candidates, got ${r.calls}`);
  },
  check(w) {
    assert(
      (w.snapshots.max.stored ?? 3) === (w.state.stored ?? 3),
      "stored-max-matches",
      `stored ${w.snapshots.max.stored}, expected ${w.state.stored}`,
    );
  },
});
