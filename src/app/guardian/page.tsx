import type { Metadata } from "next";
import GuardianPortalClient from "@/components/GuardianPortalClient";
import Navbar from "@/components/Navbar";

export const metadata: Metadata = {
  title: "Guardian Portal — MediShield AI",
  robots: { index: false, follow: false },
};

/**
 * Public guardian portal. No patient data is fetched or sent until the
 * guardian verifies their contact number (or optional Aadhaar) + patient UHID.
 */
export default async function GuardianPage({
  searchParams,
}: {
  searchParams: Promise<{ uhid?: string }>;
}) {
  const { uhid } = await searchParams;
  return (
    <>
      <Navbar />
      <GuardianPortalClient initialUhid={typeof uhid === "string" ? uhid : ""} />
    </>
  );
}
