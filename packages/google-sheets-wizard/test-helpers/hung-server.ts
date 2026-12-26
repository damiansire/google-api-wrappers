import http from "http";
import { Agent } from "https";
import net from "net";
import type { AddressInfo } from "net";
import { google } from "googleapis";
import GoogleSheetsWizard from "../src/index";
import type { SheetsAuth } from "../src/index";

// Runs the package with the real googleapis client against a server on this
// machine, and prints what the caller saw as JSON. timeout.spec.ts runs it as a
// separate process: gaxios loads node-fetch with import(), which Jest rejects.

const LIMIT_MS = 1000;

type Handler = (
  attempt: number,
  req: http.IncomingMessage,
  res: http.ServerResponse
) => void;

function answer(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const rows = { values: [["a"]] };
const accessToken = { access_token: "token", expires_in: 3600 };

const neverAnswers: Handler = () => {};

// The client waits 100 ms before the second attempt.
const dropsTheFirstAt =
  (ms: number): Handler =>
  (attempt, req) => {
    if (attempt === 1) setTimeout(() => req.socket.destroy(), ms);
  };

// The name of each case is the spreadsheet ID, or the path of the token URL.
const handlers: Record<string, Handler> = {
  busy: (attempt, _req, res) => answer(res, attempt === 1 ? 503 : 200, rows),
  getRange: neverAnswers,
  getRanges: neverAnswers,
  // The second attempt is open when the limit arrives.
  retry: dropsTheFirstAt(LIMIT_MS * 0.5),
  // The limit arrives in the pause before the second attempt.
  pause: dropsTheFirstAt(LIMIT_MS * 0.95),
  lateLogin: (_attempt, _req, res) =>
    setTimeout(answer, LIMIT_MS * 1.5, res, 200, accessToken),
  afterLateLogin: (_attempt, _req, res) => answer(res, 200, rows),
  hungLogin: (attempt, _req, res) => {
    if (attempt > 1) answer(res, 200, accessToken);
  },
  afterHungLogin: (_attempt, _req, res) => answer(res, 200, rows),
};
const received: Record<string, http.IncomingMessage[]> = {};

const server = http.createServer((req, res) => {
  const name = /^\/(?:v4\/spreadsheets\/)?(\w+)/.exec(req.url ?? "")?.[1] ?? "";
  const requests = (received[name] ??= []);
  requests.push(req);
  handlers[name]?.(requests.length, req, res);
});

// Every HTTPS connection goes to that server, whatever its host is, so nothing
// leaves this machine and no certificate is needed.
Object.assign(Agent.prototype, {
  createConnection: () =>
    net.connect((server.address() as AddressInfo).port, "127.0.0.1"),
});

function login(name: string, transporterOptions = {}) {
  const auth = new google.auth.OAuth2({
    clientId: "id",
    clientSecret: "secret",
    endpoints: { oauth2TokenUrl: `https://127.0.0.1/${name}` },
    transporterOptions,
  });
  auth.setCredentials({ refresh_token: name });
  return auth;
}

async function observe(name: string, call: Promise<unknown>) {
  const start = Date.now();
  const result = await Promise.race([
    call.then(JSON.stringify, (error: Error) => error.message),
    new Promise((resolve) => setTimeout(resolve, LIMIT_MS * 4, "still waiting")),
  ]);
  return { name, result, ms: Date.now() - start };
}

server.listen(0, "127.0.0.1", async () => {
  const sheet = (name: string, auth: SheetsAuth = "key") =>
    new GoogleSheetsWizard(auth, name, { timeoutMs: LIMIT_MS });

  // On its own and first: the client loads node-fetch in the first request, and
  // that wait would move the next cases closer to the limit.
  const busy = await observe("busy", sheet("busy").getRange("A1"));

  // The recipe of the readme for a token request that hangs.
  const recipe = login("hungLogin", { timeout: LIMIT_MS / 4 });
  const recovers = async () => {
    await sheet("afterHungLogin", recipe).getRange("A1").catch(() => {});
    return sheet("afterHungLogin", recipe).getRange("A1");
  };

  const others = await Promise.all([
    observe("getRange", sheet("getRange").getRange("A1")),
    observe("getRanges", sheet("getRanges").getRanges(["A1"])),
    observe("retry", sheet("retry").getRange("A1")),
    observe("pause", sheet("pause").getRange("A1")),
    observe("afterLateLogin", sheet("afterLateLogin", login("lateLogin")).getRange("A1")),
    observe("afterHungLogin", recovers()),
  ]);

  // Keep looking, to see what the client still does after the limit.
  await new Promise((resolve) => setTimeout(resolve, LIMIT_MS * 1.2));
  const seen = [busy, ...others].map(({ name, ...rest }) => {
    const requests = received[name] ?? [];
    const open = requests.filter((req) => !req.socket.destroyed).length;
    return [name, { ...rest, attempts: requests.length, open }];
  });
  const output = JSON.stringify(Object.fromEntries(seen));
  process.stdout.write(output, () => process.exit(0));
});
