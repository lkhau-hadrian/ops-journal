// The tracker API, the same handlers V1 serves (src/app/api/pm), mounted in V2.
export { GET, POST, PUT, PATCH, DELETE } from "@/app/api/pm/[...path]/route";
export const dynamic = "force-dynamic";
