import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  LogOut,
  MapPin,
  Mic,
  Minus,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  apiFetch,
  streamChat,
  type CartData,
  type ChatMessage,
  type OrderData,
  type ToolTrace,
  type UserProfile,
} from "./api.ts";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "egg", "gluten", "soy", "shellfish"];
const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

const STARTER_PROMPTS = [
  "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
  "order 10 paneer biryanis for the office",
  "order from R007, whatever they recommend",
  "something nice",
  "make it two",
  "swap for something less spicy",
];

function renderBoldText(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, idx) => {
    if (p.startsWith("**") && p.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {p.slice(2, -2)}
        </strong>
      );
    }
    if (p.startsWith("`") && p.endsWith("`")) {
      return (
        <code key={idx} className="rounded bg-slate-200/80 px-1 py-0.5 text-xs font-mono text-slate-800">
          {p.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{p}</span>;
  });
}

function ToolCallCard({ tool }: { tool: ToolTrace }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`rounded-lg border text-xs ${
        tool.isError ? "border-rose-200 bg-rose-50/70" : "border-emerald-200 bg-emerald-50/50"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
      >
        <div className="flex items-center gap-1.5 font-medium">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <Wrench className={`h-3.5 w-3.5 ${tool.isError ? "text-rose-600" : "text-emerald-600"}`} />
          <span className="font-mono">{tool.name}</span>
          {tool.isError ? (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
              BLOCKED
            </span>
          ) : (
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
              OK
            </span>
          )}
        </div>
        <span className="text-[10px] text-slate-500">{tool.durationMs}ms</span>
      </button>
      {open && (
        <div className="space-y-1.5 border-t border-slate-200/70 px-2.5 py-2 font-mono text-[11px]">
          <div>
            <div className="text-[10px] font-semibold uppercase text-slate-500">Input</div>
            <pre className="max-h-28 overflow-auto rounded bg-white p-1.5 text-slate-700">
              {JSON.stringify(tool.args, null, 2)}
            </pre>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase text-slate-500">Output</div>
            <pre className="max-h-40 overflow-auto rounded bg-white p-1.5 text-slate-700">
              {JSON.stringify(tool.result, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("twiggy_token"));
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("demo@twiggy.dev");
  const [password, setPassword] = useState("demo1234");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("MG Road, Bengaluru");
  const [diet, setDiet] = useState<UserProfile["diet"]>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);
  const [authError, setAuthError] = useState<string | null>(null);

  const [health, setHealth] = useState<{ llm_configured: boolean; llm_provider: string } | null>(null);
  const [cart, setCart] = useState<CartData | null>(null);
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Hi! I'm **Genie**, Twiggy's MCP-powered food assistant. Tell me what you're craving, your budget, or spice preference — I'll respect your diet & allergen guardrails and always show a preview before ordering.",
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    apiFetch<{ user: UserProfile }>("/api/me", token)
      .then((data) => {
        setUser(data.user);
        setCity(data.user.city);
        setAddress(data.user.address);
        setDiet(data.user.diet);
        setAllergens(data.user.allergens);
        setBudget(data.user.defaultBudget);
        return Promise.all([
          apiFetch<CartData>("/api/cart", token),
          apiFetch<{ orders: OrderData[] }>("/api/orders", token),
        ]);
      })
      .then(([c, o]) => {
        setCart(c);
        setOrders(o.orders);
      })
      .catch(() => {
        localStorage.removeItem("twiggy_token");
        setToken(null);
      });
  }, [token]);

  // Live Order Tracking SSE (G3)
  const activeOrderId = orders.find((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED")?.order_id;
  useEffect(() => {
    if (!token || !activeOrderId) return;
    const es = new EventSource(`/api/orders/${activeOrderId}/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener("status", (ev) => {
      try {
        const updated = JSON.parse((ev as MessageEvent).data) as OrderData;
        setOrders((prev) => prev.map((o) => (o.order_id === updated.order_id ? updated : o)));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [token, activeOrderId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const path = authMode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const body =
        authMode === "login"
          ? { email, password }
          : { email, password, name, city, address, diet, allergens, defaultBudget: budget };
      const data = await apiFetch<{ token: string; user: UserProfile }>(path, null, {
        method: "POST",
        body: JSON.stringify(body),
      });
      localStorage.setItem("twiggy_token", data.token);
      setToken(data.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    }
  }

  function handleLogout() {
    localStorage.removeItem("twiggy_token");
    setToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
  }

  async function refreshCartAndOrders() {
    if (!token) return;
    const [c, o] = await Promise.all([
      apiFetch<CartData>("/api/cart", token),
      apiFetch<{ orders: OrderData[] }>("/api/orders", token),
    ]);
    setCart(c);
    setOrders(o.orders);
  }

  async function sendMessage(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if (!text || !token || busy) return;
    setInput("");
    setBusy(true);

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: text };
    const assistantId = `a-${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolCalls: [],
    };

    const historyForApi = [...messages, userMsg]
      .filter((m) => m.id !== "welcome")
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    await streamChat(token, historyForApi, {
      onToolCall: (tool) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, toolCalls: [...(m.toolCalls ?? []), tool] } : m
          )
        );
      },
      onToken: (chunk) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m))
        );
      },
      onDone: (payload) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: payload.reply,
                  toolCalls: payload.toolCalls,
                  mode: payload.mode,
                  latencyMs: payload.latencyMs,
                }
              : m
          )
        );
        setCart(payload.cart);
        setOrders(payload.orders);
        setBusy(false);
      },
      onError: (msg) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: `Error: ${msg}` } : m))
        );
        setBusy(false);
      },
    });
  }

  function startVoiceInput() {
    const SpeechRecognition =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    const rec = new (SpeechRecognition as new () => {
      lang: string;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      start: () => void;
    })();
    rec.lang = "en-IN";
    rec.onresult = (ev) => {
      const transcript = ev.results[0][0].transcript;
      setInput(transcript);
    };
    rec.start();
  }

  async function saveProfile() {
    if (!token) return;
    const data = await apiFetch<{ user: UserProfile }>("/api/me", token, {
      method: "PATCH",
      body: JSON.stringify({ city, address, diet, allergens, defaultBudget: budget }),
    });
    setUser(data.user);
    setShowProfileModal(false);
    await refreshCartAndOrders();
  }

  async function updateQty(dishId: string, qty: number) {
    if (!token) return;
    const data = await apiFetch<CartData>(`/api/cart/items/${dishId}`, token, {
      method: "PATCH",
      body: JSON.stringify({ quantity: qty }),
    });
    setCart(data);
  }

  async function handleClearCart() {
    if (!token) return;
    const data = await apiFetch<CartData>("/api/cart", token, { method: "DELETE" });
    setCart(data);
  }

  async function handleCancelOrder(orderId: string) {
    if (!token) return;
    const updated = await apiFetch<OrderData>(`/api/orders/${orderId}/cancel`, token, { method: "POST" });
    setOrders((prev) => prev.map((o) => (o.order_id === orderId ? updated : o)));
  }

  if (!token || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-orange-50 via-white to-amber-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-orange-100 bg-white p-8 shadow-xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-twiggy-500 text-white shadow">
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">Twiggy Genie</h1>
              <p className="text-xs text-slate-500">Order food safely over MCP</p>
            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-sm font-medium">
            <button
              type="button"
              onClick={() => setAuthMode("login")}
              className={`rounded-md py-1.5 ${authMode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"}`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => setAuthMode("signup")}
              className={`rounded-md py-1.5 ${authMode === "signup" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"}`}
            >
              Sign up
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === "signup" && (
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-twiggy-500 focus:outline-none"
              />
            )}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-twiggy-500 focus:outline-none"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-twiggy-500 focus:outline-none"
            />

            {authMode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as UserProfile["diet"])}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Delivery address"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  placeholder="Default budget (₹)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <div>
                  <div className="mb-1 text-xs font-medium text-slate-600">Allergens to block:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() =>
                            setAllergens((prev) =>
                              active ? prev.filter((x) => x !== a) : [...prev, a]
                            )
                          }
                          className={`rounded-full px-2.5 py-1 text-xs font-medium border ${
                            active
                              ? "border-rose-300 bg-rose-100 text-rose-800"
                              : "border-slate-200 bg-slate-50 text-slate-600"
                          }`}
                        >
                          {a}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {authError && <p className="text-xs font-medium text-rose-600">{authError}</p>}

            <button
              type="submit"
              className="w-full rounded-lg bg-twiggy-500 py-2.5 text-sm font-semibold text-white transition hover:bg-twiggy-600"
            >
              {authMode === "login" ? "Log in & Chat with Genie" : "Create Account"}
            </button>
          </form>

          {authMode === "login" && (
            <p className="mt-4 text-center text-xs text-slate-500">
              Demo user pre-filled: <code>demo@twiggy.dev</code> / <code>demo1234</code>
              <br />
              (Veg · Peanut allergy · Bengaluru · Budget ₹500)
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-twiggy-500 text-white">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">Twiggy Genie</h1>
            <p className="text-[11px] text-slate-500">
              Connected to <code className="font-mono">/mcp</code> ·{" "}
              {health?.llm_configured ? (
                <span className="text-emerald-700 font-medium">{health.llm_provider}</span>
              ) : (
                <span className="text-amber-700 font-medium">Guided MCP Parser (add LLM key for live AI)</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
            <MapPin className="h-3.5 w-3.5 text-twiggy-500" /> {user.city}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-semibold uppercase text-emerald-700 border border-emerald-200">
            <ShieldCheck className="h-3.5 w-3.5" /> {user.diet}
          </span>
          {user.allergens.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 font-medium text-rose-700 border border-rose-200">
              <ShieldAlert className="h-3.5 w-3.5" /> No {user.allergens.join(", ")}
            </span>
          )}
          <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800 border border-amber-200">
            Budget ₹{user.defaultBudget}
          </span>
          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            className="rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
          >
            Edit Profile
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" /> Exit
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
        {/* Chat Column */}
        <main className="flex flex-col overflow-hidden lg:col-span-8">
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {messages.map((m) => (
              <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-sm ${
                    m.role === "user"
                      ? "bg-twiggy-500 text-white"
                      : "border border-slate-200 bg-white text-slate-800"
                  }`}
                >
                  {m.role === "assistant" ? (
                    <div className="space-y-1">{renderBoldText(m.content || (busy ? "Calling MCP tools..." : ""))}</div>
                  ) : (
                    m.content
                  )}
                </div>

                {m.toolCalls && m.toolCalls.length > 0 && (
                  <div className="mt-2 w-full max-w-[85%] space-y-1.5">
                    {m.toolCalls.map((tc, i) => (
                      <ToolCallCard key={i} tool={tc} />
                    ))}
                  </div>
                )}

                {m.role === "assistant" && m.latencyMs !== undefined && (
                  <span className="mt-1 text-[10px] text-slate-400">
                    {m.mode === "llm" ? "Live LLM" : "Guided MCP Parser"} · {m.toolCalls?.length ?? 0} tool call(s) ·{" "}
                    {m.latencyMs}ms
                  </span>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          {/* Starter Prompts */}
          <div className="flex gap-1.5 overflow-x-auto border-t border-slate-200 bg-slate-50/80 px-4 py-2">
            {STARTER_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                disabled={busy}
                onClick={() => sendMessage(p)}
                className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700 hover:border-twiggy-500 hover:text-twiggy-600 disabled:opacity-50"
              >
                {p}
              </button>
            ))}
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
          >
            <button
              type="button"
              onClick={startVoiceInput}
              title="Voice input (en-IN)"
              className="rounded-xl border border-slate-200 p-2.5 text-slate-600 hover:bg-slate-100"
            >
              <Mic className="h-4 w-4" />
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Ask Genie... e.g. "spicy veg under ₹300 in 30 min"'
              className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm focus:border-twiggy-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-twiggy-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-twiggy-600 disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> Send
            </button>
          </form>
        </main>

        {/* Right Panel: Live Cart + Order Tracker */}
        <aside className="flex flex-col gap-4 overflow-y-auto border-l border-slate-200 bg-white p-4 lg:col-span-4">
          {/* Cart */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <ShoppingCart className="h-4 w-4 text-twiggy-500" />
                Live Cart
                {cart && cart.item_count > 0 && (
                  <span className="rounded-full bg-twiggy-500 px-2 py-0.5 text-xs text-white">
                    {cart.item_count}
                  </span>
                )}
              </div>
              {cart && cart.items.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearCart}
                  className="text-xs font-medium text-rose-600 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>

            {!cart || cart.items.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                Your cart is empty. Ask Genie to add something!
              </p>
            ) : (
              <div className="space-y-3">
                {cart.restaurant && (
                  <div className="text-xs font-medium text-slate-600">
                    From <span className="text-slate-900 font-semibold">{cart.restaurant.name}</span>{" "}
                    {cart.eta_minutes ? `· ETA ${cart.eta_minutes} min` : ""}
                  </div>
                )}

                <div className="space-y-2">
                  {cart.items.map((item) => (
                    <div
                      key={item.dish_id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 pr-2">
                        <div className="truncate font-semibold text-slate-900">{item.name}</div>
                        <div className="text-[11px] text-slate-500">
                          ₹{item.unit_price} · spice {item.spice_level}/5 · {item.veg_type}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                          className="rounded border border-slate-300 p-1 hover:bg-slate-100"
                        >
                          {item.quantity === 1 ? <Trash2 className="h-3 w-3 text-rose-600" /> : <Minus className="h-3 w-3" />}
                        </button>
                        <span className="w-5 text-center font-semibold">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                          className="rounded border border-slate-300 p-1 hover:bg-slate-100"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-1 border-t border-slate-200 pt-2 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{cart.subtotal}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery fee</span>
                    <span>{cart.delivery_fee === 0 ? "FREE" : `₹${cart.delivery_fee}`}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>GST (5%)</span>
                    <span>₹{cart.tax}</span>
                  </div>
                  <div className="flex justify-between pt-1 text-sm font-bold text-slate-900">
                    <span>Total</span>
                    <span>₹{cart.total_amount}</span>
                  </div>
                </div>

                {cart.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendMessage("yes")}
                  className="w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Confirm & Place Order (via Genie)
                </button>
              </div>
            )}
          </section>

          {/* Live Orders */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <div className="mb-3 flex items-center gap-2 font-semibold text-slate-900">
              <Clock className="h-4 w-4 text-twiggy-500" />
              Live Order Tracking (SSE)
            </div>
            {orders.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">No orders placed yet.</p>
            ) : (
              <div className="space-y-3">
                {orders.slice(0, 3).map((order) => {
                  const stageIdx = STAGES.indexOf(order.status as (typeof STAGES)[number]);
                  const cancelled = order.status === "CANCELLED";
                  return (
                    <div key={order.order_id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-slate-900">{order.order_id}</span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            cancelled
                              ? "bg-rose-100 text-rose-700"
                              : order.status === "DELIVERED"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-orange-100 text-orange-700"
                          }`}
                        >
                          {cancelled ? (
                            <XCircle className="h-3 w-3" />
                          ) : order.status === "DELIVERED" ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : null}
                          {order.status}
                        </span>
                      </div>
                      <div className="mt-1 text-slate-600">
                        {order.restaurant_name} · ₹{order.total_amount} · ETA {order.eta_minutes}m
                      </div>
                      {!cancelled && (
                        <div className="mt-2.5 grid grid-cols-5 gap-1">
                          {STAGES.map((st, idx) => (
                            <div
                              key={st}
                              title={st}
                              className={`h-1.5 rounded-full ${idx <= stageIdx ? "bg-twiggy-500" : "bg-slate-200"}`}
                            />
                          ))}
                        </div>
                      )}
                      {(order.status === "PLACED" || order.status === "ACCEPTED") && (
                        <button
                          type="button"
                          onClick={() => handleCancelOrder(order.order_id)}
                          className="mt-2 text-[11px] font-medium text-rose-600 hover:underline"
                        >
                          Cancel Order
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Edit Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-slate-900">Edit Guardrail Profile</h2>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as UserProfile["diet"])}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="veg">Veg</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-veg</option>
              </select>
            </div>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Delivery address"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              placeholder="Default budget (₹)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() =>
                      setAllergens((prev) => (active ? prev.filter((x) => x !== a) : [...prev, a]))
                    }
                    className={`rounded-full px-2.5 py-1 text-xs font-medium border ${
                      active
                        ? "border-rose-300 bg-rose-100 text-rose-800"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveProfile}
                className="rounded-lg bg-twiggy-500 px-4 py-1.5 text-sm font-semibold text-white hover:bg-twiggy-600"
              >
                Save Profile
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
