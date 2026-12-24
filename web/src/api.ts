export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  defaultBudget: number;
}

export interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTrace[];
  mode?: string;
  latencyMs?: number;
}

export interface CartData {
  items: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    veg_type: string;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  restaurant: { id: string; name: string; is_open: boolean; city: string } | null;
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number | null;
  delivery_address: string;
  warnings: string[];
}

export interface OrderData {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
  items: Array<{ dish_id: string; name: string; quantity: number; line_total: number }>;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  created_at: string;
  events: Array<{ status: string; note: string; timestamp: string }>;
}

const API_BASE = import.meta.env.VITE_API_BASE || "";

export async function apiFetch<T>(path: string, token: string | null, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function streamChat(
  token: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  handlers: {
    onToolCall: (t: ToolTrace) => void;
    onToken: (chunk: string) => void;
    onDone: (payload: {
      reply: string;
      mode: string;
      latencyMs: number;
      toolCalls: ToolTrace[];
      cart: CartData;
      orders: OrderData[];
      placedOrderId?: string;
    }) => void;
    onError: (msg: string) => void;
  }
) {
  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ messages, stream: true }),
  });

  if (!res.ok || !res.body) {
    handlers.onError(`Chat failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const part of parts) {
      const lines = part.split("\n");
      let event = "message";
      let dataStr = "";
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (event === "tool_call") handlers.onToolCall(parsed);
        else if (event === "token") handlers.onToken(parsed.text);
        else if (event === "done") handlers.onDone(parsed);
        else if (event === "error") handlers.onError(parsed.message);
      } catch {
        // skip malformed chunk
      }
    }
  }
}
