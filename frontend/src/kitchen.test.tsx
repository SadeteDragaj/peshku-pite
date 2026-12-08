/* Kitchen display: timer thresholds, item tick-offs, long-press undo, all-day counts, recall. */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrderCard, { ageBand } from "./features/kds/OrderCard";
import { allDayCounts } from "./features/kds/KdsBoard";
import { handleKdsEvent, onKdsEvent, useKdsStore } from "./features/kds/kdsStore";
import type { Order } from "./features/kds/types";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const NOW = Date.parse("2026-12-05T19:30:00Z");
const order = (over: Partial<Order> = {}): Order => ({
  id: "o-1",
  table_id: "t7",
  table_number: 7,
  status: "pending",
  notes: "",
  created_at: new Date(NOW - 3 * 60_000).toISOString(),
  updated_at: new Date(NOW).toISOString(),
  items: [
    { id: "i1", menu_item_id: "m-qebapa", name: "Qebapa", station: "grill", quantity: 2, unit_price: 6, subtotal: 12, special_instructions: "salca anash" },
    { id: "i2", menu_item_id: "m-lemon", name: "Limonadë", station: "bar", quantity: 1, unit_price: 2.5, subtotal: 2.5, special_instructions: "", done_at: new Date(NOW).toISOString() },
  ],
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  cleanup();
});

describe("ticket timer", () => {
  it("turns amber and red at the restaurant's own thresholds", () => {
    expect(ageBand(7, 8, 15).level).toBe("ok");
    expect(ageBand(8, 8, 15).level).toBe("warn");
    expect(ageBand(15, 8, 15).level).toBe("late");
    expect(ageBand(5, 4, 6).level).toBe("warn");
  });

  it("shows minutes and how many lines are done", () => {
    render(<OrderCard order={order()} now={NOW} onUpdateStatus={() => {}} />);
    expect(screen.getByText("3 min")).toBeTruthy();
    expect(screen.getByText("1/2 gati")).toBeTruthy();
    expect(screen.getByText("! salca anash")).toBeTruthy();
  });

  it("only shows the lines of the chosen station", () => {
    render(<OrderCard order={order()} now={NOW} station="bar" onUpdateStatus={() => {}} />);
    expect(screen.queryByText(/Qebapa/)).toBeNull();
    expect(screen.getByText("1/1 gati")).toBeTruthy();
  });
});

describe("ticket actions", () => {
  it("ticks an item off", () => {
    const toggle = vi.fn();
    render(<OrderCard order={order()} now={NOW} onUpdateStatus={() => {}} onToggleItem={toggle} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "2× Qebapa gati" }));
    expect(toggle).toHaveBeenCalledWith("o-1", "i1", true);
    fireEvent.click(screen.getByRole("checkbox", { name: "1× Limonadë gati" }));
    expect(toggle).toHaveBeenLastCalledWith("o-1", "i2", false);
  });

  it("moves forward on a tap and undoes on a long press", () => {
    vi.useFakeTimers();
    const update = vi.fn();
    const undo = vi.fn();
    const o = order({ status: "preparing" });
    render(<OrderCard order={o} now={NOW} onUpdateStatus={update} onUndo={undo} />);
    const button = screen.getByRole("button", { name: "Shëno gati" });
    fireEvent.click(button);
    expect(update).toHaveBeenCalledWith("o-1", "ready");
    fireEvent.pointerDown(button);
    act(() => void vi.advanceTimersByTime(700));
    fireEvent.pointerUp(button);
    fireEvent.click(button); // the click that ends a long press is not a tap
    expect(undo).toHaveBeenCalledWith(o);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("lets only serving roles mark a ready ticket served", () => {
    const ready = order({ status: "ready" });
    const { unmount } = render(<OrderCard order={ready} now={NOW} onUpdateStatus={() => {}} />);
    expect(screen.queryByRole("button", { name: "U shërbye" })).toBeNull();
    expect(screen.getByText("Pret kamarierin")).toBeTruthy();
    unmount();
    render(<OrderCard order={ready} now={NOW} canServe onUpdateStatus={() => {}} />);
    expect(screen.getByRole("button", { name: "U shërbye" })).toBeTruthy();
  });
});

describe("all-day panel", () => {
  it("adds up what is still to cook, by item", () => {
    const a = order();
    const b = order({ id: "o-2", items: [{ ...a.items[0], id: "i3", quantity: 3 }] });
    expect(allDayCounts([a, b], "all")).toEqual([{ id: "m-qebapa", name: "Qebapa", qty: 5 }]);
    expect(allDayCounts([a, b], "bar")).toEqual([]);
  });
});

describe("kitchen store", () => {
  it("ticks off optimistically and rolls back when refused", async () => {
    useKdsStore.setState({ orders: { "o-1": order() } });
    vi.stubGlobal("fetch", vi.fn(() => json({ detail: "Order is closed" }, 400)));
    await expect(useKdsStore.getState().toggleItem("o-1", "i1", true)).rejects.toThrow();
    expect(useKdsStore.getState().orders["o-1"].items[0].done_at).toBeFalsy();
  });

  it("passes live events to listeners and keeps the order from the event", () => {
    const heard = vi.fn();
    const off = onKdsEvent(heard);
    const o = order({ status: "preparing" });
    handleKdsEvent({ event: "order_item_done", order: o });
    expect(heard).toHaveBeenCalled();
    expect(useKdsStore.getState().orders["o-1"].status).toBe("preparing");
    off();
  });
});

describe("kitchen display look", () => {
  it("is dark and colours a ticket by its state: amber while cooking, terracotta when late, sage when ready", () => {
    expect(ageBand(3, 8, 15).pill).toContain("bg-kitchen-raised");
    expect(ageBand(9, 8, 15).pill).toContain("bg-kitchen-preparing");
    expect(ageBand(20, 8, 15).pill).toContain("bg-kitchen-late");
    const { unmount } = render(<OrderCard order={order({ status: "preparing" })} now={NOW} onUpdateStatus={() => {}} />);
    const ticket = screen.getByTestId("ticket");
    expect(ticket.className).toContain("bg-kitchen-card");
    expect(screen.getByRole("button", { name: "Shëno gati" }).className).toContain("bg-kitchen-ready");
    unmount();
  });
});
