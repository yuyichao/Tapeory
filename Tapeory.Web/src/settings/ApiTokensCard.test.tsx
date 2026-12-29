import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiTokensCard } from "./ApiTokensCard";

const jsonResponse = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body }) as Response;
const token = { id: 4, name: "Lab assistant", createdAt: "2026-12-29T10:00:00Z", lastUsedAt: null };

describe("ApiTokensCard", () => {
  beforeEach(() => {
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a token, shows it once, and deletes it", async () => {
    let tokens: unknown[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        tokens = [token];
        return jsonResponse({ details: token, token: "tapeory_secret" });
      }
      if (init?.method === "DELETE") {
        tokens = [];
        return jsonResponse(null, 204);
      }
      return jsonResponse(tokens);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ApiTokensCard icon={null} />);
    expect(screen.getByRole("link", { name: "How to print with it" })).toHaveAttribute("href", "/llms.txt");

    fireEvent.change(screen.getByLabelText("What it is for"), { target: { value: " Lab assistant " } });
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));

    expect(await screen.findByText("tapeory_secret")).toBeInTheDocument();
    expect(await screen.findByText("never used")).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(String(post[0])).toBe("/api/auth/tokens");
    expect(JSON.parse(post[1]!.body as string)).toEqual({ name: "Lab assistant" });

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("never used")).not.toBeInTheDocument());
    expect(screen.queryByText("tapeory_secret")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "DELETE" && String(url) === "/api/auth/tokens/4")).toBe(true);
  });
});
