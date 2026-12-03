import { appUrl } from "./auth";
import { cols, type ObjectId } from "./db";

/** Base for a workspace's short links in API responses: its verified custom domain, else this app's URL. */
export async function shortBase(req: Request, workspaceId: ObjectId): Promise<string> {
  const ws = await (await cols()).workspaces.findOne({ _id: workspaceId }, { projection: { shortDomain: 1 } });
  return ws?.shortDomain?.verified ? `https://${ws.shortDomain.host}` : appUrl(req);
}
