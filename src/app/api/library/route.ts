import { NextResponse } from "next/server";
import { LIBRARY_ROOT, readLibrary } from "@/lib/library";
export const dynamic = "force-dynamic";
export function GET() { return NextResponse.json({ root: LIBRARY_ROOT, departments: readLibrary() }); }
