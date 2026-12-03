import { afterEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.fn();

vi.mock("@capacitor/core", () => ({
  CapacitorHttp: {
    request: (...args: unknown[]) => requestMock(...args),
  },
}));

import { capacitorFetch } from "./supabaseCapacitorFetch";

describe("capacitorFetch", () => {
  afterEach(() => {
    requestMock.mockReset();
  });

  it("uses responseType text for HEAD (PostgREST count / badge cloche)", async () => {
    requestMock.mockResolvedValueOnce({
      status: 200,
      data: "",
      headers: { "content-range": "0-0/3" },
    });

    const res = await capacitorFetch(
      "https://example.supabase.co/rest/v1/in_app_notifications?select=id&read=eq.false",
      { method: "HEAD", headers: { Prefer: "count=exact" } },
    );

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "HEAD",
        responseType: "text",
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-range")).toBe("0-0/3");
    expect(await res.text()).toBe("");
  });

  it("accepts JSON array already parsed by CapacitorHttp", async () => {
    requestMock.mockResolvedValueOnce({
      status: 200,
      data: [{ id: "n1" }],
      headers: { "content-type": "application/json" },
    });

    const res = await capacitorFetch(
      "https://example.supabase.co/rest/v1/in_app_notifications?select=id",
      { method: "GET" },
    );

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        responseType: "text",
      }),
    );
    await expect(res.json()).resolves.toEqual([{ id: "n1" }]);
  });

  it("accepts empty JSON array response", async () => {
    requestMock.mockResolvedValueOnce({
      status: 200,
      data: [],
      headers: { "content-type": "application/json" },
    });

    const res = await capacitorFetch(
      "https://example.supabase.co/rest/v1/in_app_notifications?select=id",
      { method: "GET" },
    );

    await expect(res.json()).resolves.toEqual([]);
  });

  it("treats an iOS empty-JSON substitute on 201 as an empty success body", async () => {
    requestMock.mockResolvedValueOnce({
      status: 201,
      data: "The data couldn’t be read because it isn’t in the correct format.",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-length": "0",
      },
    });

    const res = await capacitorFetch("https://example.supabase.co/rest/v1/photo_reports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: "POST", responseType: "text" }),
    );
    expect(res.status).toBe(201);
    expect(res.ok).toBe(true);
    const body = await res.text();
    expect(body).toBe("");
    expect(() => {
      if (body !== "") JSON.parse(body);
    }).not.toThrow();
  });

  it("treats the same iOS sentence without content-length as an empty 201", async () => {
    requestMock.mockResolvedValueOnce({
      status: 201,
      data: "The data couldn't be read because it isn't in the correct format.",
      headers: { "content-type": "application/json" },
    });

    const res = await capacitorFetch("https://example.supabase.co/rest/v1/reports", {
      method: "POST",
      body: "{}",
    });

    expect(res.status).toBe(201);
    expect(await res.text()).toBe("");
  });

  it("does not turn a non-empty unreadable 201 into success", async () => {
    requestMock.mockResolvedValueOnce({
      status: 201,
      data: "The data couldn’t be read because it isn’t in the correct format.",
      headers: { "content-type": "application/json", "content-length": "48" },
    });

    const res = await capacitorFetch("https://example.supabase.co/rest/v1/photo_reports", {
      method: "POST",
      body: "{}",
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ code: "non_json_response" });
  });

  it("keeps a non-JSON error body intact so the caller can read the status first", async () => {
    requestMock.mockResolvedValueOnce({
      status: 502,
      data: "The origin web server returned an invalid response",
      headers: { "content-type": "text/plain", "content-length": "52" },
    });

    const res = await capacitorFetch("https://example.supabase.co/rest/v1/photo_reports", {
      method: "POST",
      body: "{}",
    });

    expect(res.status).toBe(502);
    expect(res.ok).toBe(false);
    expect(await res.text()).toBe("The origin web server returned an invalid response");
  });

  it("still returns PostgREST JSON errors", async () => {
    requestMock.mockResolvedValueOnce({
      status: 403,
      data: { code: "42501", message: "permission denied for table photo_reports" },
      headers: { "content-type": "application/json" },
    });

    const res = await capacitorFetch("https://example.supabase.co/rest/v1/photo_reports", {
      method: "POST",
      body: "{}",
    });

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      code: "42501",
      message: "permission denied for table photo_reports",
    });
  });
});
