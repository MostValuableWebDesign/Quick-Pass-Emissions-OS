"use client";
import { createContext, useContext } from "react";

const BusinessNameContext = createContext("Emissions OS");

/** Provided by the app shell so shared page headings name the signed-in business. */
export const BusinessNameProvider = BusinessNameContext.Provider;

export function BusinessEyebrow() {
  return <>{`${useContext(BusinessNameContext)} Operations`.toUpperCase()}</>;
}
