import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Panel } from "@/app/platform/panel";
import type { View } from "./broker";
export function render(v: View, notice?: string) {
  return (
    '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link href="/platform.css" rel="stylesheet"></head><body>' +
    renderToStaticMarkup(<Panel v={v} notice={notice} />) +
    "</body></html>"
  );
}
