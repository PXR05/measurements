import React, { useContext } from "react";
import { Context } from "../model";
import { LoadingState } from "./ui";

export function LabGate({ children }: { children: React.ReactNode }) {
  const lab = useContext(Context);
  if (!lab) {
    return <LoadingState label="Loading measurement catalog…" />;
  }
  return <>{children}</>;
}
