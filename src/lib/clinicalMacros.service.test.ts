import { beforeEach, describe, expect, it, vi } from "vitest";

import API, { SESSION_KEY, UNAUTHORIZED_EVENT, saveSession } from "./api";
import { decryptData, encryptData, type EncryptedObject } from "./crypto";
import {
  CONCEPTS_AUTOCOMPLETE,
  MACROS_CARD,
  MACROS_SUGGEST,
  autocompleteConcepts,
  fetchMacroCard,
  suggestMacros,
  type MacroSuggestRequest,
} from "./clinicalMacros.service";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  default: { get: vi.fn(), post: vi.fn() },
}));

const post = vi.mocked(API.post);
const get = vi.mocked(API.get);

/** The `/enc/` wire shape: a bare `{ iv, encryptedData, authTag }`, for errors too. */
const encrypted = async (body: unknown) => (await encryptData(body)).encryptedPayload;

/** What axios rejects with; `isAxiosError` keys off the flag. */
const axiosError = (status: number, data: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, statusText: "", data, headers: {}, config: {} },
  });

beforeEach(() => {
  saveSession({ token: "test-token", fullName: "Dr Test", contactNumber: null, DoctorID: "DOC1", ClinicID: "CL1", clinicName: null });
  post.mockReset();
  get.mockReset();
});

describe("suggestMacros", () => {
  const payload: MacroSuggestRequest = {
    symptoms_text: "high fever + bleeding",
    patient: { temp_c: "40.5" },
    top_k: 5,
  };

  it("posts the encrypted envelope with the bearer token, and returns the decrypted body untouched", async () => {
    const serverBody = {
      error: false,
      data_version: { version: "1.1", sha256: "abc" },
      extracted_concepts: [],
      red_flags: [{ severity: "ROUTINE" }, { severity: "EMERGENCY" }],
      pending_red_flags: [],
      suggestions: [],
      disqualified: [],
    };
    post.mockResolvedValue({ status: 200, data: await encrypted(serverBody) });

    const res = await suggestMacros(payload);

    expect(post).toHaveBeenCalledTimes(1);
    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe(MACROS_SUGGEST);
    expect(config).toMatchObject({ headers: { Authorization: "Bearer test-token" } });

    // The body is the envelope, not the plaintext payload.
    expect(Object.keys(body as object)).toEqual(["encryptedPayload"]);
    const envelope = (body as { encryptedPayload: EncryptedObject }).encryptedPayload;
    expect(envelope).toEqual({
      iv: expect.any(String),
      encryptedData: expect.any(String),
      authTag: expect.any(String),
    });
    expect(await decryptData(envelope)).toEqual(payload);

    // No client-side re-sorting or reshaping.
    expect(res).toEqual({ error: false, data: serverBody });
  });

  it("passes an encrypted 400 msg through", async () => {
    post.mockRejectedValue(
      axiosError(400, await encrypted({ error: true, msg: "Temperature (°C) must be between 25 and 45" }))
    );

    const res = await suggestMacros({ patient: { temp_c: 98.6 } });

    expect(res).toEqual({
      error: true,
      status: 400,
      msg: "Temperature (°C) must be between 25 and 45",
    });
  });

  it("reads a plaintext 401/403 { message }", async () => {
    post.mockRejectedValue(axiosError(403, { message: "Access denied" }));

    const res = await suggestMacros(payload);

    expect(res).toEqual({ error: true, status: 403, msg: "Access denied" });
  });

  it("signs out on a 401, not on a 403", async () => {
    const onUnauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    post.mockRejectedValueOnce(axiosError(403, { message: "Access denied" }));
    await suggestMacros(payload);
    expect(onUnauthorized).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(axiosError(401, { message: "Access Denied / Unauthorized request" }));
    await suggestMacros(payload);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  });

  it("sends the signed-in doctor's token", async () => {
    post.mockResolvedValue({ status: 200, data: await encrypted({ error: false, suggestions: [] }) });
    await suggestMacros(payload);
    expect(post.mock.calls[0][2]).toMatchObject({ headers: { Authorization: "Bearer test-token" } });
  });

  it("falls back to the axios message on an undecryptable body", async () => {
    post.mockRejectedValue(axiosError(502, "<html>Bad Gateway</html>"));

    const res = await suggestMacros(payload);

    expect(res).toMatchObject({ error: true, status: 502 });
  });

  it("does not call the API when nobody is signed in", async () => {
    localStorage.removeItem(SESSION_KEY);

    const res = await suggestMacros(payload);

    expect(post).not.toHaveBeenCalled();
    expect(res).toMatchObject({ error: true, status: 401 });
  });
});

describe("fetchMacroCard", () => {
  it("gets the card by id and decrypts it", async () => {
    get.mockResolvedValue({
      status: 200,
      data: await encrypted({ error: false, macro: { macro_id: "MACRO_0001" } }),
    });

    const res = await fetchMacroCard("MACRO_0001");

    expect(get.mock.calls[0][0]).toBe(`${MACROS_CARD}/MACRO_0001`);
    expect(res).toMatchObject({ error: false, data: { macro: { macro_id: "MACRO_0001" } } });
  });

  it("passes an encrypted 404 msg through", async () => {
    get.mockRejectedValue(axiosError(404, await encrypted({ error: true, msg: "Macro not found" })));

    expect(await fetchMacroCard("MACRO_9999")).toEqual({
      error: true,
      status: 404,
      msg: "Macro not found",
    });
  });
});

describe("autocompleteConcepts", () => {
  it("sends q in the plain query string and decrypts the concepts", async () => {
    const concepts = [
      { concept_id: "FEVER_CPT", canonical_name: "Fever", concept_type: "SYMPTOM", name_derived: false },
    ];
    get.mockResolvedValue({ status: 200, data: await encrypted({ error: false, concepts }) });

    const res = await autocompleteConcepts(" fev ");

    const [url, config] = get.mock.calls[0];
    expect(url).toBe(CONCEPTS_AUTOCOMPLETE);
    expect(config).toMatchObject({ params: { q: "fev" } });
    expect(res).toEqual({ error: false, data: concepts });
  });

  it("answers a blank query with an empty list without calling the API", async () => {
    expect(await autocompleteConcepts("  ")).toEqual({ error: false, data: [] });
    expect(get).not.toHaveBeenCalled();
  });
});
