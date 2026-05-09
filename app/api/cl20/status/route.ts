import { NextResponse } from "next/server";
import { localSetupStatus, networkConfig } from "@/lib/cl20-sepolia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const status = await localSetupStatus(networkConfig(searchParams.get("network")));
    return NextResponse.json({ ok: true, status });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Setup check failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
