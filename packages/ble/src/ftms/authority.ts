export type TrainerAuthority =
  | { readonly kind: "inactive"; readonly reason: string }
  | { readonly kind: "acquiring"; readonly step: "control" | "start" | "neutral" | "stopping" }
  | { readonly kind: "active" }
  | { readonly kind: "lost"; readonly reason: string }
  | { readonly kind: "failed"; readonly reason: string; readonly reconnectRequired: boolean };
