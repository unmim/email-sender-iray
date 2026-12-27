import { NextResponse } from "next/server";
import { ValidationError } from "@/domain/errors";
import { authenticateApiRequest, apiErrorResponse, rateLimitResponse } from "@/lib/api/route";
import { cancelOneTimeSchedule } from "@/lib/scheduling/read-one-time-schedules";
import { recordApiAudit } from "@/lib/api/audit";

interface CancelScheduleRouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(
  request: Request,
  context: CancelScheduleRouteContext,
): Promise<NextResponse> {
  try {
    const verifiedKey = await authenticateApiRequest(request, ["schedules:write"]);
    const limited = await rateLimitResponse(verifiedKey);
    if (limited) return limited;

    const { id } = await context.params;
    if (!id || id.length > 200) {
      throw new ValidationError("Invalid schedule id");
    }

    const schedule = await cancelOneTimeSchedule(verifiedKey.organizationId, id);

    await recordApiAudit({
      organizationId: verifiedKey.organizationId,
      apiKeyId: verifiedKey.apiKeyId,
      action: "schedule.cancelled",
      targetType: "email_message",
      targetId: schedule.id,
      metadata: { previousStatus: "scheduled", status: schedule.status },
      ipAddress: request.headers.get("cf-connecting-ip"),
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json({ schedule });
  } catch (error: unknown) {
    return apiErrorResponse(error, "API /v1/schedules/:id/cancel");
  }
}
