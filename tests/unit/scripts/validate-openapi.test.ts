import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OPENAPI_SPEC_PATH,
  checkOpenApiDocument,
  validateOpenApiDocument,
  validateOpenApiFile,
} from "../../../scripts/validate-openapi.mjs";

const REPO_ROOT = process.cwd();

const MINIMAL_SPEC = `openapi: 3.1.0
info:
  title: ESIray
  version: 1.0.0
paths:
  /api/v1/send:
    post:
      operationId: sendEmail
      responses:
        "200":
          description: Accepted
`;

function writeContract(contents: string): string {
  const root = mkdtempSync(join(tmpdir(), "esiray-openapi-"));
  mkdirSync(join(root, "public"), { recursive: true });
  writeFileSync(join(root, "public", "openapi.yaml"), contents, "utf8");
  return root;
}

describe("OpenAPI 3.1 validation", () => {
  it("accepts the published contract", async () => {
    const result = await validateOpenApiFile(join(REPO_ROOT, OPENAPI_SPEC_PATH));

    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("accepts a minimal well-formed document", async () => {
    const result = await validateOpenApiDocument(MINIMAL_SPEC);

    expect(result.valid).toBe(true);
  });

  it("rejects a document without the required info title", async () => {
    const result = await validateOpenApiDocument(MINIMAL_SPEC.replace("  title: ESIray\n", ""));

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.message).join(" ")).toContain("title");
  });

  it("rejects a response map that is not an object", async () => {
    const result = await validateOpenApiDocument(
      MINIMAL_SPEC.replace(
        '        "200":\n          description: Accepted',
        '        "200": oops',
      ),
    );

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects a path template without a matching path parameter", async () => {
    const spec = `openapi: 3.1.0
info:
  title: ESIray
  version: 1.0.0
paths:
  /api/v1/schedules/{id}:
    get:
      operationId: getSchedule
      responses:
        "200":
          description: OK
`;

    const result = await validateOpenApiDocument(spec);

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.message).join(" ")).toContain("path parameter");
  });

  it("rejects a reference that does not resolve", async () => {
    const spec = `${MINIMAL_SPEC}components:
  schemas:
    Broken:
      $ref: "#/components/schemas/DoesNotExist"
`;

    const result = await validateOpenApiDocument(spec);

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.message).join(" ")).toContain("reference");
  });

  it("rejects a document that is not OpenAPI 3.1", async () => {
    const result = await validateOpenApiDocument(
      MINIMAL_SPEC.replace("openapi: 3.1.0", "openapi: 3.0.3"),
    );

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.message).join(" ")).toContain(
      "must declare OpenAPI 3.1",
    );
  });

  it("reports the validated OpenAPI version", async () => {
    const result = await validateOpenApiDocument(MINIMAL_SPEC);

    expect(result.version).toBe("3.1");
  });
});

describe("OpenAPI preflight check", () => {
  it("passes for the published contract", async () => {
    const check = await checkOpenApiDocument(REPO_ROOT);

    expect(check.id).toBe("openapi:valid");
    expect(check.status).toBe("pass");
  });

  it("fails when the contract is invalid", async () => {
    const root = writeContract(MINIMAL_SPEC.replace("  title: ESIray\n", ""));

    const check = await checkOpenApiDocument(root);

    rmSync(root, { recursive: true, force: true });
    expect(check.status).toBe("fail");
    expect(check.message).toContain("not a valid OpenAPI 3.1 document");
  });

  it("fails when the contract file is missing", async () => {
    const root = mkdtempSync(join(tmpdir(), "esiray-openapi-"));

    const check = await checkOpenApiDocument(root);

    rmSync(root, { recursive: true, force: true });
    expect(check.status).toBe("fail");
    expect(check.message).toContain("missing");
  });
});
