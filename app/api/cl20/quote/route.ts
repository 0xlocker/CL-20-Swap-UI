import { NextResponse } from "next/server";
import { cl20Quote, networkConfig } from "@/lib/cl20-sepolia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const ethIn = searchParams.get("ethIn") || "";
    const quote = await cl20Quote(ethIn, networkConfig(searchParams.get("network")).id);
    return NextResponse.json({ ok: true, quote });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Quote failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
