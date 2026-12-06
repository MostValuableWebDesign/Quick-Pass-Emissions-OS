export const PANEL_REFRESH_EVENT = "quickpass:refresh-panels";

export type PanelRefreshRequest = CustomEvent<{ complete: () => void }>;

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
