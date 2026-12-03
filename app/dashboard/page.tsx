import type { Metadata } from "next";
import BulkEmailApp from "../ui/BulkEmailApp";

export const metadata: Metadata = { title: "Dashboard · Bulk Mailer" };

export default function Dashboard() {
  return <BulkEmailApp />;
}
