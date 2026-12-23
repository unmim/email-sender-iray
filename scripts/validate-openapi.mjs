#!/usr/bin/env node
/**
 * OpenAPI 3.1 semantic validation for public/openapi.yaml.
 *
 * `public/openapi.yaml` is the single source of truth for the public REST
 * surface. A YAML parse is not enough: the document can be syntactically
 * perfect and still describe an API that no client can call (a missing
 * `info.title`, a path template without a matching parameter, a `$ref` that
 * does not resolve). This module validates the document against the OpenAPI
 * 3.1 schema **and** the semantic rules (path parameters, reference
 * resolution) with `@scalar/openapi-parser` — the same vendor as the Scalar
 * docs UI the project already renders at `/docs`.
 *
 * The validator is **read-only and local**: it reads one file and prints
 * errors. It never contacts a remote environment.
 *
 * Usage:
 *   node scripts/validate-openapi.mjs            # validates public/openapi.yaml
 *   node scripts/validate-openapi.mjs <file>     # validates another document
 *
 * Exit code: 0 = valid, 1 = invalid or unreadable.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { validate } from "@scalar/openapi-parser";

/** The published contract, relative to the repository root. */
export const OPENAPI_SPEC_PATH = "public/openapi.yaml";

/** The repository root, derived from this file's location. */
const REPO_ROOT = resolve(import.meta.dirname, "..");

/**
 * The OpenAPI version the published contract must declare.
 *
 * `@scalar/openapi-parser` validates Swagger 2.0 and OpenAPI 3.0/3.1/3.2
 * documents, so a spec that is downgraded to 3.0.3 would still pass the
 * validator. ESIray publishes a **3.1** contract (`public/openapi.yaml`
 * declares `openapi: 3.1.0`), so the version is part of the gate: a
 * downgraded spec is a contract change that has to fail loudly.
 */
export const REQUIRED_OPENAPI_VERSION = "3.1";

/**
 * Validates an OpenAPI document.
 *
 * @param {string | Record<string, unknown>} spec The YAML text or the parsed document.
 * @returns {Promise<{ valid: boolean, version: string | undefined, errors: Array<{ path: string, message: string }> }>}
 */
export async function validateOpenApiDocument(spec) {
  const result = await validate(spec);
  const errors = (result.errors ?? []).map((error) => ({
    path: error.path ?? "",
    message: error.message ?? String(error),
  }));
  const version = result.version;

  if (result.valid && version !== REQUIRED_OPENAPI_VERSION) {
    return {
      valid: false,
      version,
      errors: [
        {
          path: "/openapi",
          message: `the contract must declare OpenAPI ${REQUIRED_OPENAPI_VERSION}, found ${version ?? "an unsupported version"}`,
        },
      ],
    };
  }

  return { valid: result.valid, version, errors };
}

/**
 * Validates the OpenAPI document at a path.
 *
 * @param {string} filePath
 * @returns {Promise<{ valid: boolean, version: string | undefined, errors: Array<{ path: string, message: string }> }>}
 */
export async function validateOpenApiFile(filePath) {
  return validateOpenApiDocument(readFileSync(filePath, "utf8"));
}

/**
 * The release-preflight check: is the published contract a valid OpenAPI 3.1
 * document?
 *
 * @param {string} root Repository root.
 * @returns {Promise<{ id: string, status: "pass" | "warn" | "fail", message: string }>}
 */
export async function checkOpenApiDocument(root) {
  const specPath = join(root, OPENAPI_SPEC_PATH);
  if (!existsSync(specPath)) {
    return {
      id: "openapi:valid",
      status: "fail",
      message: `${OPENAPI_SPEC_PATH} is missing`,
    };
  }

  try {
    const { valid, errors, version } = await validateOpenApiFile(specPath);
    if (valid) {
      return {
        id: "openapi:valid",
        status: "pass",
        message: `${OPENAPI_SPEC_PATH} is a valid OpenAPI ${version} document`,
      };
    }
    const summary = errors
      .slice(0, 5)
      .map((error) => `${error.path || "/"} ${error.message}`)
      .join("; ");
    const overflow = errors.length > 5 ? ` (+${errors.length - 5} more)` : "";
    return {
      id: "openapi:valid",
      status: "fail",
      message: `${OPENAPI_SPEC_PATH} is not a valid OpenAPI 3.1 document: ${summary}${overflow}`,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      id: "openapi:valid",
      status: "fail",
      message: `${OPENAPI_SPEC_PATH} could not be parsed: ${reason}`,
    };
  }
}

async function main() {
  const target = process.argv[2]
    ? resolve(process.cwd(), process.argv[2])
    : join(REPO_ROOT, OPENAPI_SPEC_PATH);

  if (!existsSync(target)) {
    console.error(`OpenAPI document not found: ${target}`);
    process.exit(1);
  }

  let result;
  try {
    result = await validateOpenApiFile(target);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`${target} could not be parsed: ${reason}`);
    process.exit(1);
  }

  if (result.valid) {
    console.log(`${target} is a valid OpenAPI ${result.version} document`);
    process.exit(0);
  }

  console.error(`${target} is not a valid OpenAPI ${REQUIRED_OPENAPI_VERSION} document:`);
  for (const error of result.errors) {
    console.error(`  - ${error.path || "/"} ${error.message}`);
  }
  process.exit(1);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"))) {
  await main();
}
