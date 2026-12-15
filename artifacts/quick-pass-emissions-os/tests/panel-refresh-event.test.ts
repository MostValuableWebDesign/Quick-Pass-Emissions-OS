import { describe, expect, it, vi } from "vitest";
import { listenForPanelRefresh, requestPanelRefresh } from "../src/components/panel-refresh-event";

describe("panel pull-to-refresh event", () => {
  it("runs the registered panel refresh and completes the gesture afterward", async () => {
    const target = new EventTarget();
    let finishRefresh!: () => void;
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        }),
    );
    const complete = vi.fn();
    const stopListening = listenForPanelRefresh(target, refresh);

    requestPanelRefresh(target, complete);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(complete).not.toHaveBeenCalled();

    finishRefresh();
    await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce());
    stopListening();
  });

  it("clears the pull indicator if no panel refresh handler is mounted", () => {
    const complete = vi.fn();
    requestPanelRefresh(new EventTarget(), complete);
    expect(complete).toHaveBeenCalledOnce();
  });

  it("completes the gesture even when a panel refresh rejects", async () => {
    const target = new EventTarget();
    const complete = vi.fn();
    const stopListening = listenForPanelRefresh(target, () => Promise.reject(new Error("offline")));

    requestPanelRefresh(target, complete);
    await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce());
    stopListening();
  });
});
