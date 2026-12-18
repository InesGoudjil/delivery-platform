"use client";

import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useModals } from "@/components/modals";

/** Opens the New Delivery dialog in place. */
export function NewDeliveryButton({ label, className }: { label: string; className?: string }) {
  const { setShowNewDeliveryModal } = useModals();
  const { canEdit } = useWorkspaceRole();
  if (!canEdit) return null;

  return (
    <Button type="button" aria-haspopup="dialog" onClick={() => setShowNewDeliveryModal(true)} className={className}>
      <Plus className="size-4" />
      <span>{label}</span>
    </Button>
  );
}
