import "react";

declare global {
  namespace React {
    namespace JSX {
      interface IntrinsicElements {
        "px-select": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            value?: string;
            placeholder?: string;
            label?: string;
            disabled?: boolean;
            name?: string;
          },
          HTMLElement
        >;
        "px-combobox": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            name?: string;
            value?: string;
            placeholder?: string;
            label?: string;
            disabled?: boolean;
            required?: boolean;
            "allow-custom"?: boolean;
            "empty-text"?: string;
            multiple?: boolean;
          },
          HTMLElement
        >;
        "px-switch": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            checked?: boolean;
            disabled?: boolean;
            label?: string;
            name?: string;
            value?: string;
          },
          HTMLElement
        >;
        "px-number-field": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            value?: string | number;
            min?: number;
            max?: number;
            step?: number;
            disabled?: boolean;
            label?: string;
            name?: string;
          },
          HTMLElement
        >;
        "px-popover": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            align?: "start" | "end";
            placement?: "top" | "bottom" | "left" | "right";
          },
          HTMLElement
        >;
        "px-dropdown": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            align?: "start" | "end";
          },
          HTMLElement
        >;
        "px-alert-dialog": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            open?: boolean;
            label?: string;
          },
          HTMLElement
        >;
        "px-dialog": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            open?: boolean;
            size?: "sm" | "md" | "lg";
            frame?: "none" | "cloud" | "stone" | "wood";
            closedby?: "any" | "closerequest" | "none";
            label?: string;
          },
          HTMLElement
        >;
        "px-drawer": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            open?: boolean;
            side?: "left" | "right";
            size?: "sm" | "md" | "lg" | "full";
            label?: string;
          },
          HTMLElement
        >;
        "px-toggle": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            pressed?: boolean;
            disabled?: boolean;
          },
          HTMLElement
        >;
        "px-toggle-group": React.DetailedHTMLProps<
          React.HTMLAttributes<HTMLElement> & {
            value?: string;
          },
          HTMLElement
        >;
      }
    }
  }
}
