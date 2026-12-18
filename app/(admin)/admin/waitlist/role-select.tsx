"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WAITLIST_ROLES, type WaitlistRole } from "@/core/entities/waitlist";

export type RoleChoice = WaitlistRole | null;
const NONE = "__none";

export function RoleSelect({
  value,
  onChange,
  none = "Any role",
}: {
  value: RoleChoice;
  onChange: (value: RoleChoice) => void;
  none?: string;
}) {
  const items = [{ value: NONE, label: none }, ...WAITLIST_ROLES.map((role) => ({ value: role as string, label: role as string }))];
  return (
    <Select
      items={items}
      value={value ?? NONE}
      onValueChange={(next) => onChange(!next || next === NONE ? null : (next as WaitlistRole))}
    >
      <SelectTrigger size="sm" aria-label="Role">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
