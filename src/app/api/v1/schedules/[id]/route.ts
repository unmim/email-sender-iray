import { NextResponse } from "next/server";
import { ValidationError } from "@/domain/errors";
import { authenticateApiRequest, apiErrorResponse, rateLimitResponse } from "@/lib/api/route";
import { getOneTimeSchedule } from "@/lib/scheduling/read-one-time-schedules";

interface ScheduleRouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: ScheduleRouteContext): Promise<NextResponse> {
  try {
    const verifiedKey = await authenticateApiRequest(request, ["schedules:read"]);
    const limited = await rateLimitResponse(verifiedKey);
    if (limited) return limited;

    const { id } = await context.params;
    if (!id || id.length > 200) {
      throw new ValidationError("Invalid schedule id");
    }

    const schedule = await getOneTimeSchedule(verifiedKey.organizationId, id);
    return NextResponse.json({ schedule });
  } catch (error: unknown) {
    return apiErrorResponse(error, "API /v1/schedules/:id");
  }
}
