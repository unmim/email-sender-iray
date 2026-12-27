import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { env } from "cloudflare:workers";
import { fakePaddleApiKey } from "../../../helpers/fake-keys";
import {
  PaddleApiError,
  paddleRequest,
  createPaddleProduct,
  createPaddlePrice,
  getPaddleTransaction,
} from "@/lib/paddle/client";

const fetchMock = vi.fn();

function okResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    text: vi.fn().mockResolvedValue(JSON.stringify({ data })),
  };
}

function failResponse(status: number, body: string) {
  return {
    ok: false,
    status,
    text: vi.fn().mockResolvedValue(body),
  };
}

function firstCall(): [string, RequestInit] {
  const call = fetchMock.mock.calls[0];
  if (!call) throw new Error("fetch was not called");
  return call as unknown as [string, RequestInit];
}

describe("PaddleApiError", () => {
  it("carries status and raw body on an Error subclass", () => {
    const error = new PaddleApiError("boom", 422, '{"error":1}');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PaddleApiError");
    expect(error.message).toBe("boom");
    expect(error.status).toBe(422);
    expect(error.body).toBe('{"error":1}');
  });
});

describe("paddleRequest", () => {
  beforeEach(() => {
    env.PADDLE_API_KEY = fakePaddleApiKey("client");
    env.PADDLE_ENVIRONMENT = undefined;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    env.PADDLE_API_KEY = undefined;
    env.PADDLE_ENVIRONMENT = undefined;
  });

  it("throws when the API key is missing without calling fetch", async () => {
    env.PADDLE_API_KEY = undefined;

    await expect(paddleRequest("GET", "/products")).rejects.toMatchObject({
      name: "PaddleApiError",
      message: "PADDLE_API_KEY is not configured",
      status: 0,
      body: "",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("targets the sandbox host by default with bearer auth headers", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "prod_1" }));

    const result = await paddleRequest<{ id: string }>("GET", "/products");

    const [url, init] = firstCall();
    expect(url).toBe("https://sandbox-api.paddle.com/products");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({
      Authorization: `Bearer ${fakePaddleApiKey("client")}`,
      "Content-Type": "application/json",
    });
    expect(result).toEqual({ id: "prod_1" });
  });

  it("targets the live host when PADDLE_ENVIRONMENT is live", async () => {
    env.PADDLE_ENVIRONMENT = "live";
    fetchMock.mockResolvedValue(okResponse({}));

    await paddleRequest("GET", "/transactions/tx_1");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.paddle.com/transactions/tx_1");
  });

  it("serializes the request body as JSON", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "tx" }));

    await paddleRequest("POST", "/transactions", { amount: "1000" });

    const init = firstCall()[1];
    expect(init.body).toBe(JSON.stringify({ amount: "1000" }));
  });

  it("omits the body when none is given", async () => {
    fetchMock.mockResolvedValue(okResponse({}));

    await paddleRequest("GET", "/products");

    expect(firstCall()[1].body).toBeUndefined();
  });

  it("throws PaddleApiError with status and raw body on non-2xx", async () => {
    fetchMock.mockResolvedValue(failResponse(422, '{"error":{"code":"invalid"}}'));

    await expect(paddleRequest("POST", "/prices")).rejects.toMatchObject({
      name: "PaddleApiError",
      message: "Paddle API POST /prices failed with 422",
      status: 422,
      body: '{"error":{"code":"invalid"}}',
    });
  });
});

describe("createPaddleProduct", () => {
  beforeEach(() => {
    env.PADDLE_API_KEY = fakePaddleApiKey("client");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs /products with the default software tax category", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "prod_1" }));

    const product = await createPaddleProduct({ name: "Starter" });

    const [url, init] = firstCall();
    expect(url).toBe("https://sandbox-api.paddle.com/products");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      name: "Starter",
      tax_category: "software",
    });
    expect(product).toEqual({ id: "prod_1" });
  });

  it("forwards description and a custom tax category", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "prod_2" }));

    await createPaddleProduct({
      name: "Pro",
      description: "Pro tier",
      taxCategory: "digital",
    });

    const init = firstCall()[1];
    expect(JSON.parse(init.body as string)).toEqual({
      name: "Pro",
      description: "Pro tier",
      tax_category: "digital",
    });
  });
});

describe("createPaddlePrice", () => {
  beforeEach(() => {
    env.PADDLE_API_KEY = fakePaddleApiKey("client");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs /prices without billing_cycle when none is provided", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "pri_1" }));

    const price = await createPaddlePrice({
      productId: "prod_1",
      unitPrice: "15000000",
      currencyCode: "USD",
    });

    const [url, init] = firstCall();
    expect(url).toBe("https://sandbox-api.paddle.com/prices");
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      product_id: "prod_1",
      unit_price: { amount: "15000000", currency_code: "USD" },
    });
    expect("billing_cycle" in body).toBe(false);
    expect(price).toEqual({ id: "pri_1" });
  });

  it("includes billing_cycle when provided", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "pri_2" }));

    await createPaddlePrice({
      productId: "prod_1",
      description: "Starter monthly",
      unitPrice: "15000000",
      currencyCode: "USD",
      billingCycle: { frequency: 1, interval: "month" },
    });

    const body = JSON.parse(firstCall()[1].body as string);
    expect(body.billing_cycle).toEqual({ frequency: 1, interval: "month" });
    expect(body.description).toBe("Starter monthly");
  });

  it("serializes a null billingCycle as absent", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "pri_3" }));

    await createPaddlePrice({
      productId: "prod_1",
      unitPrice: "59000000",
      currencyCode: "USD",
      billingCycle: null,
    });

    const body = JSON.parse(firstCall()[1].body as string);
    expect("billing_cycle" in body).toBe(false);
  });
});

describe("getPaddleTransaction", () => {
  beforeEach(() => {
    env.PADDLE_API_KEY = fakePaddleApiKey("client");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GETs the transaction by id", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "tx_99", status: "ready" }));

    const transaction = await getPaddleTransaction("tx_99");

    const [url, init] = firstCall();
    expect(url).toBe("https://sandbox-api.paddle.com/transactions/tx_99");
    expect(init.method).toBe("GET");
    expect(transaction).toEqual({ id: "tx_99", status: "ready" });
  });
});
