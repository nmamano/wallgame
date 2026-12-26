import { afterEach, expect, spyOn, test } from "bun:test";
import { deleteAccount } from "./api";

const UNSURE =
  "We cannot tell if your account is deleted. Reload the page to see.";

let fetchSpy: { mockRestore: () => void } | undefined;
afterEach(() => fetchSpy?.mockRestore());
const serverGives = (answer: () => Promise<Response>) => {
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    answer as unknown as typeof fetch,
  );
};
const says = (status: number, body: object) => () =>
  Promise.resolve(Response.json(body, { status }));

test.each(["deleted", "finishing"] as const)("%s", async (status) => {
  serverGives(says(200, { status }));
  expect(await deleteAccount()).toEqual({ status });
});

test("a no of our server comes in its own words", () => {
  const error = "Nothing was deleted. Please try again.";
  serverGives(says(500, { error }));
  expect(deleteAccount()).rejects.toThrow(error);
});

const page = (status: number) => () =>
  Promise.resolve(new Response("<html>Bad gateway</html>", { status }));
test.each([
  ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["an error page of the web server", page(502)],
  ["a page that says yes, but is not ours", page(200)],
  ["the login is gone already", says(401, { error: "Unauthorized" })],
] as [string, () => Promise<Response>][])(
  "%s: it does not say what happened",
  (_name, answer) => {
    serverGives(answer);
    expect(deleteAccount()).rejects.toThrow(UNSURE);
  },
);
