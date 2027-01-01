import { redirect } from "next/navigation";
import NotificationSettingsClient from "@/components/NotificationSettingsClient";
import { getHospitalSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function DashboardSettingsPage() {
  const session = await getHospitalSession();
  if (!session) redirect("/login");
  return <NotificationSettingsClient />;
}
