import type { SourceRefreshStatus } from "@/lib/source-refresh";

export const PANEL_REFRESH_EVENT = "quickpass:refresh-panels";
export const PERFORMANCE_REFRESH_RESULT_EVENT = "quickpass:performance-refresh-result";

export type PanelRefreshRequest = CustomEvent<{ complete: () => void }>;
export type PerformanceRefreshResult = {
  status: SourceRefreshStatus;
  error: string | null;
};

export function listenForPanelRefresh(target: EventTarget, refresh: () => Promise<unknown>) {
  const listener = (event: Event) => {
    const request = event as PanelRefreshRequest;
    request.preventDefault();
    void Promise.resolve()
      .then(refresh)
      .catch(() => undefined)
      .finally(request.detail.complete);
  };
  target.addEventListener(PANEL_REFRESH_EVENT, listener);
  return () => target.removeEventListener(PANEL_REFRESH_EVENT, listener);
}

export function requestPanelRefresh(target: EventTarget, complete: () => void) {
  const request = new CustomEvent<{ complete: () => void }>(PANEL_REFRESH_EVENT, {
    cancelable: true,
    detail: { complete },
  });
  target.dispatchEvent(request);
  if (!request.defaultPrevented) complete();
}

export function listenForPerformanceRefreshResult(
  target: EventTarget,
  onResult: (result: PerformanceRefreshResult) => void,
) {
  const listener = (event: Event) =>
    onResult((event as CustomEvent<PerformanceRefreshResult>).detail);
  target.addEventListener(PERFORMANCE_REFRESH_RESULT_EVENT, listener);
  return () => target.removeEventListener(PERFORMANCE_REFRESH_RESULT_EVENT, listener);
}

export function publishPerformanceRefreshResult(
  target: EventTarget,
  result: PerformanceRefreshResult,
) {
  target.dispatchEvent(
    new CustomEvent<PerformanceRefreshResult>(PERFORMANCE_REFRESH_RESULT_EVENT, {
      detail: result,
    }),
  );
}
