/**
 * scripts/paddle-setup.mjs
 *
 * Creates the Paddle Billing products and prices for the ESIray plan tiers
 * and prints the resulting price IDs as environment variable lines to paste
 * into `.env.local` (and, encrypted, into the Cloudflare dashboard).
 *
 * Usage:
 *   PADDLE_API_KEY=paddl_xxx PADDLE_ENVIRONMENT=sandbox node scripts/paddle-setup.mjs
 *   PADDLE_API_KEY=paddl_xxx PADDLE_ENVIRONMENT=live    node scripts/paddle-setup.mjs
 *
 * Safe to re-run: existing products with the same names are reused and an
 * existing price with the same product and description is reused, so no
 * duplicate products or prices are created. Sandbox is the default
 * environment, so local testing never touches live billing; pass
 * `PADDLE_ENVIRONMENT=live` with a live API key to provision live billing.
 */

const BASE_URLS = {
  sandbox: "https://sandbox-api.paddle.com",
  live: "https://api.paddle.com",
};

const PLANS_PRODUCT_NAME = "ESIray Plans";

const RECURRENCE = [
  {
    envVar: "PADDLE_PRICE_ID_STARTER",
    amount: "19.00",
    description: "ESIray Starter — 50,000 routed emails/month",
  },
  {
    envVar: "PADDLE_PRICE_ID_PRO",
    amount: "69.00",
    description: "ESIray Pro — 250,000 routed emails/month",
  },
  {
    envVar: "PADDLE_PRICE_ID_ENTERPRISE",
    amount: "249.00",
    description: "ESIray Enterprise — contracted volume",
  },
];

const PADDLE_TIMEOUT_MS = 15_000;

const apiKey = process.env.PADDLE_API_KEY;
const environment = resolveEnvironment(process.env.PADDLE_ENVIRONMENT);
const baseUrl = BASE_URLS[environment];

if (!apiKey) {
  console.error(
    "PADDLE_API_KEY is required (create one in the Paddle dashboard under Developer tools > API keys)",
  );
  process.exit(1);
}

function resolveEnvironment(configured) {
  const value = configured?.trim();
  if (!value) return "sandbox";
  const normalized = value.toLowerCase();
  if (normalized === "live" || normalized === "sandbox") return normalized;
  console.error(
    `PADDLE_ENVIRONMENT must be "sandbox" or "live" (received "${value}"). ` +
      "An unrecognised value would silently provision the sandbox instead of live billing.",
  );
  process.exit(1);
}

async function paddleRequest(method, path, body) {
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(PADDLE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `Paddle ${method} ${path} request failed: ${
        error instanceof Error ? error.message : "network error"
      }`,
    );
  }
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Paddle ${method} ${path} failed with ${response.status}: ${raw}`);
  }
  const parsed = JSON.parse(raw);
  return parsed.data;
}

async function findProductByName(name) {
  const products = await paddleRequest("GET", "/products?per_page=200");
  const items = Array.isArray(products) ? products : [];
  return items.find((product) => product.name === name) ?? null;
}

async function ensureProduct(name, description) {
  const existing = await findProductByName(name);
  if (existing) {
    console.log(`Reusing existing product: ${name} (${existing.id})`);
    return existing;
  }
  const created = await paddleRequest("POST", "/products", {
    name,
    description,
    tax_category: "software",
  });
  console.log(`Created product: ${name} (${created.id})`);
  return created;
}

async function findPriceByDescription(productId, description) {
  const prices = await paddleRequest(
    "GET",
    `/prices?product_id=${encodeURIComponent(productId)}&per_page=200`,
  );
  const items = Array.isArray(prices) ? prices : [];
  return items.find((price) => price.description === description) ?? null;
}

async function ensurePrice(input) {
  const existing = await findPriceByDescription(input.productId, input.description);
  if (existing) {
    console.log(`Reusing existing price ${input.label}: ${existing.id} ($${input.amount}/month)`);
    return existing;
  }

  const body = {
    product_id: input.productId,
    description: input.description,
    unit_price: { amount: input.amount, currency_code: "USD" },
  };
  if (input.billingCycle) {
    body.billing_cycle = input.billingCycle;
  }
  const price = await paddleRequest("POST", "/prices", body);
  console.log(`Created price ${input.label}: ${price.id} ($${input.amount}/month)`);
  return price;
}

async function main() {
  console.log(`Paddle environment: ${environment} (${baseUrl})`);

  const plansProduct = await ensureProduct(
    PLANS_PRODUCT_NAME,
    "ESIray subscription plans — Starter, Pro, Enterprise",
  );

  const monthlyCycle = { frequency: 1, interval: "month" };
  const results = {};

  for (const plan of RECURRENCE) {
    const price = await ensurePrice({
      productId: plansProduct.id,
      description: plan.description,
      amount: plan.amount,
      billingCycle: monthlyCycle,
      label: plan.envVar,
    });
    results[plan.envVar] = price.id;
  }

  console.log(
    "\nPaste these into .env.local (and set them encrypted in Cloudflare for production):",
  );
  for (const [envVar, priceId] of Object.entries(results)) {
    console.log(`${envVar}=${priceId}`);
  }
  console.log(
    `\nAlso set PADDLE_ENVIRONMENT=${environment} and PADDLE_WEBHOOK_SECRET=<secret from the webhook destination>.`,
  );
  console.log(
    "Register the webhook destination URL in the Paddle dashboard: https://<your-domain>/api/webhooks/paddle",
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
