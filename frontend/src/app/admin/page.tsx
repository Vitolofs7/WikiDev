import type { Metadata } from "next";
import { AdminUsersWorkspace } from "@/auth/components/AdminUsersWorkspace";

export const metadata: Metadata = {
  title: "Gestión de usuarios — WikiDev",
};

export default function AdminPage() {
  return <AdminUsersWorkspace />;
}
