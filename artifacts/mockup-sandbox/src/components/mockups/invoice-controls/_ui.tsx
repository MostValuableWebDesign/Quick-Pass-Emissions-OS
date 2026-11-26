import type { ComponentProps } from "react";
export function Button(props: ComponentProps<"button">) {
  return (
    <button
      {...props}
      className={"button button-primary " + (props.className ?? "")}
    />
  );
}
