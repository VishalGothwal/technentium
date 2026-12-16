import { api } from "@/server/http";
import { listIssues, listIssuesForModel } from "@/server/modules/catalog/catalog.service";

/** GET /api/v1/repair/issues?categoryId=&modelId= — public; with modelId each issue carries its estimated price. */
export const GET = api(async (req) => {
  const categoryId = req.nextUrl.searchParams.get("categoryId");
  const modelId = req.nextUrl.searchParams.get("modelId");
  if (!categoryId) return [];
  return modelId ? listIssuesForModel(categoryId, modelId) : listIssues(categoryId);
});
