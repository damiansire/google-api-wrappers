import { execFileSync } from "child_process";
import path from "path";

// index.spec.ts replaces googleapis whole, so it only sees the options that the
// package passes. Here the real client runs against a local server that hangs.

interface Seen {
  result: string;
  ms: number;
  /** Requests that reached the server, also after the call ended. */
  attempts: number;
  /** Requests whose connection was still open at the end. */
  open: number;
}

describe("timeoutMs with the real googleapis client", () => {
  let seen: Record<string, Seen>;

  beforeAll(() => {
    const root = path.join(__dirname, "..");
    const output = execFileSync(
      process.execPath,
      [
        "--require",
        "ts-node/register/transpile-only",
        path.join(root, "test-helpers", "hung-server.ts"),
      ],
      { cwd: root, encoding: "utf8" }
    );
    seen = JSON.parse(output);
  }, 60000);

  it.each([
    ["getRange, when the server never answers", "getRange", 1],
    ["getRanges, when the server never answers", "getRanges", 1],
    ["a second attempt that is open at the limit", "retry", 2],
    ["the pause before a second attempt", "pause", 1],
    ["the request for the access token", "afterLateLogin", 0],
  ])("ends at the limit, and sends nothing later: %s", (_name, key, attempts) => {
    expect(seen[key]).toMatchObject({
      result: "Error fetching data: The request timed out after 1000 ms.",
      attempts,
      open: 0,
    });
    expect(seen[key]?.ms).toBeGreaterThan(900);
    expect(seen[key]?.ms).toBeLessThan(1400);
  });

  it("still tries again when the server is busy", () => {
    expect(seen["busy"]).toMatchObject({ result: '[["a"]]', attempts: 2 });
  });

  it("recovers from a hung token request if the auth client has a timeout", () => {
    expect(seen["afterHungLogin"]).toMatchObject({ result: '[["a"]]' });
  });
});
