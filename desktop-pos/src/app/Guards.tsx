import type { ReactNode } from "react";
import { Database, Lock } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import type { Permission } from "@/lib/permissions";
import { EmptyState } from "@/components/ui/Display";

export function RequirePermission({ any, adminOnly, pos, children }: { any?: Permission[]; adminOnly?: boolean; pos?: boolean; children: ReactNode }) {
  const { can, isAdmin, posReady } = useAuth();
  if (pos && !posReady) {
    return (
      <div className="m-8 rounded-xl border border-line bg-card">
        <EmptyState
          icon={<Database className="size-6" />}
          title="POS database update not installed"
          message="This module uses the new POS tables and functions. An administrator needs to review and apply the SQL files in desktop-pos/database/migrations-for-review (staging first). Website-backed modules — workshop, customers, vehicles, inventory and suppliers — work already."
        />
      </div>
    );
  }
  const allowed = adminOnly ? isAdmin : !any || any.length === 0 || any.some(can);
  if (!allowed) {
    return (
      <div className="m-8 rounded-xl border border-line bg-card">
        <EmptyState icon={<Lock className="size-6" />} title="No access" message="Your account does not have permission for this module. Ask an administrator to update your permissions." />
      </div>
    );
  }
  return <>{children}</>;
}
