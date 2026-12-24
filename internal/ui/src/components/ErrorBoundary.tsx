import React from "react";
import { ActionLink, Button } from "./ui";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "Unexpected error" };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-lg mx-auto my-12 p-6 bg-surface border border-edge">
          <h1 className="m-0 font-display font-normal text-xl text-fg">
            Something went wrong
          </h1>
          <p className="mt-2 mb-4 text-muted font-mono text-[12px] break-words">
            {this.state.message}
          </p>
          <div className="inline-flex items-stretch divide-x divide-edge border border-edge">
            <Button
              flush
              variant="primary"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
                window.location.reload();
              }}
            >
              Reload page
            </Button>
            <ActionLink
              flush
              to="/overview"
              variant="secondary"
              onClick={() => this.setState({ hasError: false, message: "" })}
            >
              Go to Overview
            </ActionLink>
            <ActionLink
              flush
              to="/"
              variant="secondary"
              onClick={() => this.setState({ hasError: false, message: "" })}
            >
              Home
            </ActionLink>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
