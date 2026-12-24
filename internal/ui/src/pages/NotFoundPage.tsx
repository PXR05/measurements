import React from "react";
import { ActionLink, EmptyState, PageHeader } from "../components/ui";

export function NotFoundPage() {
  return (
    <section className="min-w-0">
      <PageHeader title="Page not found" />
      <EmptyState
        title="404 - Route not found"
        description="The requested page does not exist or may have moved."
        action={
          <div className="inline-flex items-stretch divide-x divide-edge border border-edge">
            <ActionLink flush variant="primary" to="/">
              Home
            </ActionLink>
            <ActionLink flush variant="secondary" to="/overview">
              Overview
            </ActionLink>
            <ActionLink flush variant="secondary" to="/explorer">
              Explorer
            </ActionLink>
          </div>
        }
      />
    </section>
  );
}
