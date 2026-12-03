import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";

export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const rows = await (await cols()).contacts.aggregate<{ _id: string; n: number }>([{ $match: { workspaceId: user.ws } }, { $unwind: "$tags" }, { $group: { _id: "$tags", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 200 }]).toArray();
  return Response.json(rows.map((r) => ({ tag: r._id, count: r.n })));
}
