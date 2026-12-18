import type { TextareaProps } from "@mantine/core";
import { ReactNode } from "react";

const ORDER: TextareaProps["inputWrapperOrder"] = ["label", "input", "description", "error"];

/**
 * Props for a field whose check shows under it: what the check found, or the
 * error. Its room, `lines` of text, is kept while empty, so a result moves
 * nothing.
 */
export function fieldCheck(found: ReactNode, error: ReactNode, lines = 1) {
  const line = { "data-lines": lines };
  return {
    inputWrapperOrder: ORDER,
    description: error ? undefined : found || "\u00a0",
    error: error || undefined,
    classNames: { description: "field-check", error: "field-check" },
    descriptionProps: line,
    errorProps: line,
  };
}
