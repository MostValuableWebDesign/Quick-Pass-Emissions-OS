export function isPayrollEligibleRole(jobRole: string | null | undefined) {
  return jobRole?.trim().toLowerCase() === "inspector";
}

export const payrollEligibleRoleWhere = {
  jobRole: { equals: "Inspector", mode: "insensitive" as const },
};
