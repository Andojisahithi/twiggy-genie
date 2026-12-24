import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type { DatabaseSync } from "node:sqlite";
import type { OrderStatus } from "./types.js";

export const ORDER_LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

const STAGE_NOTES: Record<OrderStatus, string> = {
  PLACED: "Order received by Twiggy.",
  ACCEPTED: "Restaurant accepted your order.",
  PREPARING: "Kitchen is freshly preparing your dishes.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order and is on the way.",
  DELIVERED: "Order delivered. Enjoy your meal!",
  CANCELLED: "Order was cancelled.",
};

export const orderEventsBus = new EventEmitter();
orderEventsBus.setMaxListeners(200);

function getStageSeconds(): number {
  const parsed = Number(process.env.ORDER_STAGE_SECONDS ?? 15);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15;
}

/**
 * Advances an active order based on elapsed time since creation.
 * Timestamp-driven progression ensures the lifecycle survives restarts cleanly.
 */
export function syncOrderStatus(db: DatabaseSync, orderId: string): OrderStatus | null {
  const row = db
    .prepare(`SELECT id, status, created_at FROM orders WHERE id = ?`)
    .get(orderId) as unknown as { id: string; status: OrderStatus; created_at: string } | undefined;

  if (!row) return null;
  if (row.status === "CANCELLED" || row.status === "DELIVERED") return row.status;

  const elapsedSeconds = (Date.now() - new Date(row.created_at).getTime()) / 1000;
  const stageSeconds = getStageSeconds();
  const targetIndex = Math.min(
    ORDER_LIFECYCLE.length - 1,
    Math.max(0, Math.floor(elapsedSeconds / stageSeconds))
  );
  const currentIndex = ORDER_LIFECYCLE.indexOf(row.status);

  if (targetIndex <= currentIndex) return row.status;

  const updateOrder = db.prepare(`UPDATE orders SET status = ?, updated_at = ? WHERE id = ?`);
  const insertEvent = db.prepare(`
    INSERT INTO order_events (id, order_id, status, note, timestamp)
    VALUES (?, ?, ?, ?, ?)
  `);

  let latestStatus: OrderStatus = row.status;
  for (let i = currentIndex + 1; i <= targetIndex; i++) {
    const status = ORDER_LIFECYCLE[i];
    const ts = new Date(new Date(row.created_at).getTime() + i * stageSeconds * 1000).toISOString();
    insertEvent.run(`evt-${crypto.randomUUID()}`, orderId, status, STAGE_NOTES[status], ts);
    updateOrder.run(status, ts, orderId);
    latestStatus = status;
    orderEventsBus.emit(`order:${orderId}`, {
      orderId,
      status,
      note: STAGE_NOTES[status],
      timestamp: ts,
    });
  }

  return latestStatus;
}

export function syncAllActiveOrders(db: DatabaseSync): void {
  const rows = db
    .prepare(`SELECT id FROM orders WHERE status NOT IN ('DELIVERED', 'CANCELLED')`)
    .all() as unknown as Array<{ id: string }>;
  for (const r of rows) {
    syncOrderStatus(db, r.id);
  }
}

export function startOrderSimulator(db: DatabaseSync): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      syncAllActiveOrders(db);
    } catch {
      // Keep simulator resilient
    }
  }, 3000);
  timer.unref();
  return timer;
}
