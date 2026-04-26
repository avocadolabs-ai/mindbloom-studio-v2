/**
 * Paddle.js (Billing v2) loader + checkout helper.
 *
 * Configure with two Vite env vars (set in Replit Secrets / env, prefixed with VITE_):
 *   VITE_PADDLE_CLIENT_TOKEN   — public client-side token from Paddle dashboard
 *   VITE_PADDLE_PRICE_ID       — the Pro plan price/product id (pri_xxx)
 *   VITE_PADDLE_ENV (optional) — "sandbox" (default) or "production"
 */

type PaddleCheckoutEvents = {
  onSuccess?: () => void;
  onClose?: () => void;
  onError?: (err: unknown) => void;
};

type PaddleCheckout = {
  open: (opts: {
    items: { priceId: string; quantity: number }[];
    customer?: { email?: string };
    customData?: Record<string, unknown>;
  }) => void;
};

type PaddleSdk = {
  Initialize: (opts: {
    token: string;
    environment?: "sandbox" | "production";
    eventCallback?: (event: { name: string; data?: unknown }) => void;
  }) => void;
  Checkout: PaddleCheckout;
};

declare global {
  interface Window {
    Paddle?: PaddleSdk;
  }
}

const SCRIPT_SRC = "https://cdn.paddle.com/paddle/v2/paddle.js";

let loadPromise: Promise<PaddleSdk | null> | null = null;
let initialized = false;
let activeHandlers: PaddleCheckoutEvents | null = null;

function readEnv(name: string): string | undefined {
  const v = (import.meta.env as Record<string, string | undefined>)[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function isPaddleConfigured(): boolean {
  return Boolean(readEnv("VITE_PADDLE_CLIENT_TOKEN") && readEnv("VITE_PADDLE_PRICE_ID"));
}

function loadScript(): Promise<PaddleSdk | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.Paddle) return Promise.resolve(window.Paddle);
  if (loadPromise) return loadPromise;

  loadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(window.Paddle ?? null));
      existing.addEventListener("error", () => reject(new Error("Failed to load Paddle.js")));
      return;
    }
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () => resolve(window.Paddle ?? null);
    s.onerror = () => reject(new Error("Failed to load Paddle.js"));
    document.head.appendChild(s);
  });

  return loadPromise;
}

async function initPaddle(): Promise<PaddleSdk | null> {
  const sdk = await loadScript();
  if (!sdk) return null;
  if (initialized) return sdk;

  const token = readEnv("VITE_PADDLE_CLIENT_TOKEN");
  if (!token) return null;

  const env = readEnv("VITE_PADDLE_ENV") === "production" ? "production" : "sandbox";

  sdk.Initialize({
    token,
    environment: env,
    eventCallback: (event) => {
      const name = event?.name ?? "";
      if (!activeHandlers) return;
      if (name.includes("checkout.completed")) activeHandlers.onSuccess?.();
      else if (name.includes("checkout.closed")) activeHandlers.onClose?.();
      else if (name.includes("checkout.error")) activeHandlers.onError?.(event);
    },
  });
  initialized = true;
  return sdk;
}

export async function openCheckout(handlers: PaddleCheckoutEvents = {}): Promise<boolean> {
  const priceId = readEnv("VITE_PADDLE_PRICE_ID");
  if (!isPaddleConfigured() || !priceId) return false;

  const sdk = await initPaddle();
  if (!sdk) return false;

  activeHandlers = handlers;
  sdk.Checkout.open({
    items: [{ priceId, quantity: 1 }],
  });
  return true;
}
