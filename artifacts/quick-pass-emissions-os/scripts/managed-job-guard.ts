// These entry points are authorized by the deployment, never by a membership.
// A drill must use the separately fenced synthetic queue.
if (
  process.env.QP_IDENTITY_MODE === "isolated" ||
  process.env.QP_OPERATIONS === "1"
) {
  throw Error("Managed jobs are unavailable in the membership rehearsal.");
}
export {};
