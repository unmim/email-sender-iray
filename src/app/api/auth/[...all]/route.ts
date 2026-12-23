import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { guardAuthRequest } from "@/lib/auth-rate-limit";

const handlers = toNextJsHandler(auth);

export const GET = handlers.GET;

export async function POST(request: Request): Promise<Response> {
  const blocked = await guardAuthRequest(request);
  if (blocked) return blocked;
  return handlers.POST(request);
}
