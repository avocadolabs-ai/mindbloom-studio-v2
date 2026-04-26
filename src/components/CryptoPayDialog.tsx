import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Copy,
  Check,
  Loader2,
  ExternalLink,
  ShieldCheck,
  Wallet,
  AlertTriangle,
  Tag,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useApp } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import {
  createCryptoOrder,
  fetchCryptoConfig,
  fetchCryptoOrder,
  type CryptoAsset,
  type CryptoConfig,
  type CryptoOrder,
} from "@/lib/api";

type CryptoPlan = "pro" | "proplus";

const PLAN_FULL_USD: Record<CryptoPlan, number> = { pro: 12.9, proplus: 19.9 };
const DISCOUNT = 0.2; // 20% off for crypto

function discounted(usd: number) {
  return Math.round(usd * (1 - DISCOUNT) * 100) / 100;
}

interface Props {
  open: boolean;
  onClose: () => void;
  initialPlan?: CryptoPlan;
}

function qrUrl(text: string): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(
    text
  )}`;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        navigator.clipboard.writeText(value);
        setCopied(true);
        toast.success(label);
        setTimeout(() => setCopied(false), 1400);
      }}
      className="h-7 gap-1.5 px-2 text-xs"
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {label}
    </Button>
  );
}

export function CryptoPayDialog({ open, onClose, initialPlan = "pro" }: Props) {
  const { t, lang } = useI18n();
  const { setPro } = useApp();
  const isZh = lang === "zh";

  const [plan, setPlan] = useState<CryptoPlan>(initialPlan);
  const [asset, setAsset] = useState<CryptoAsset>("USDT");
  const [config, setConfig] = useState<CryptoConfig | null>(null);
  const [order, setOrder] = useState<CryptoOrder | null>(null);
  const [loadingOrder, setLoadingOrder] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const pollRef = useRef<number | null>(null);

  const fullPrice = PLAN_FULL_USD[plan];
  const cryptoPrice = discounted(fullPrice);

  // Sync plan when dialog opens with a new initialPlan
  useEffect(() => {
    if (open) setPlan(initialPlan);
  }, [open, initialPlan]);

  useEffect(() => {
    if (!open) return;
    fetchCryptoConfig()
      .then(setConfig)
      .catch((e) => toast.error((e as Error).message));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (open) return;
    setOrder(null);
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!order || order.status !== "pending") return;
    const intervalMs = Math.max(5, order.poll_interval_sec ?? 12) * 1000;
    pollRef.current = window.setInterval(async () => {
      try {
        const next = await fetchCryptoOrder(order.order_id);
        setOrder(next);
        if (next.status === "paid") {
          toast.success(t("cryptoPaid"));
          setPro(true);
          window.setTimeout(onClose, 1500);
        } else if (next.status === "expired") {
          toast.warning(t("cryptoExpired"));
        }
      } catch (e) {
        console.warn("poll failed", e);
      }
    }, intervalMs);
    return () => {
      if (pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [order, onClose, setPro, t]);

  const remaining = useMemo(() => {
    if (!order) return 0;
    return Math.max(0, Math.floor((order.expires_at_ms - now) / 1000));
  }, [order, now]);

  const startOrder = async () => {
    if (!config?.enabled) {
      toast.error(t("cryptoNotConfigured"));
      return;
    }
    setLoadingOrder(true);
    try {
      const o = await createCryptoOrder(asset, cryptoPrice);
      setOrder(o);
    } catch (e) {
      toast.error((e as Error).message || "Failed to create order");
    } finally {
      setLoadingOrder(false);
    }
  };

  const qrPayload = order
    ? `tron:${order.address}?amount=${order.expected_amount}&token=${order.asset}`
    : "";

  const planLabel = (p: CryptoPlan) =>
    p === "pro"
      ? isZh ? "Pro" : "Pro"
      : isZh ? "Pro Plus" : "Pro Plus";

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-[60] bg-background/50 backdrop-blur-md"
          />
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: "spring", stiffness: 320, damping: 28 }}
              className="pointer-events-auto relative w-full max-w-md overflow-hidden rounded-2xl border border-border/70 bg-surface-elevated/95 backdrop-blur-2xl shadow-elevated"
              data-testid="dialog-crypto-pay"
            >
              <button
                onClick={onClose}
                className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label="Close"
                data-testid="button-close-crypto"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="px-7 pt-7 pb-6">
                {/* Header */}
                <div className="mb-1 flex items-center justify-center gap-2">
                  <Wallet className="h-4 w-4 text-primary" />
                  <span className="text-[10px] font-bold tracking-widest text-primary">TRC20</span>
                </div>
                <h2 className="text-center text-lg font-semibold tracking-tight">
                  {t("cryptoTitle")}
                </h2>
                <p className="mx-auto mt-1.5 max-w-sm text-center text-xs leading-relaxed text-muted-foreground">
                  {t("cryptoSubtitle")}
                </p>

                {/* Discount badge */}
                <div className="mt-3 flex justify-center">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    <Tag className="h-3 w-3" />
                    {isZh ? "加密货币支付立省 20%" : "20% off with crypto payment"}
                  </span>
                </div>

                {!order && (
                  <>
                    {/* Plan selector */}
                    <div className="mt-4 flex gap-2 rounded-xl border border-border/50 bg-background/40 p-1">
                      {(["pro", "proplus"] as CryptoPlan[]).map((p) => {
                        const full = PLAN_FULL_USD[p];
                        const disc = discounted(full);
                        return (
                          <button
                            key={p}
                            onClick={() => { setPlan(p); setOrder(null); }}
                            data-testid={`button-crypto-plan-${p}`}
                            className={`flex flex-1 flex-col items-center rounded-lg py-2 transition-all ${
                              plan === p
                                ? "bg-gradient-primary text-primary-foreground shadow-glow"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <span className="text-xs font-bold">{planLabel(p)}</span>
                            <span className={`text-[10px] line-through ${plan === p ? "opacity-60" : "opacity-40"}`}>
                              ${full}
                            </span>
                            <span className="text-sm font-semibold">${disc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {!config && (
                  <div className="mt-6 flex justify-center">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                )}

                {config && !config.enabled && (
                  <div className="mt-6 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-600 dark:text-amber-300">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{t("cryptoNotConfigured")}</span>
                    </div>
                  </div>
                )}

                {config?.enabled && !order && (
                  <>
                    {/* Token selector */}
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      {(["USDT", "USDC"] as CryptoAsset[]).map((a) => (
                        <button
                          key={a}
                          onClick={() => setAsset(a)}
                          data-testid={`button-asset-${a}`}
                          className={`rounded-lg border px-3 py-2.5 text-sm font-medium transition-all ${
                            asset === a
                              ? "border-primary/60 bg-primary/10 text-foreground shadow-sm"
                              : "border-border/60 bg-background/40 text-muted-foreground hover:bg-secondary/50"
                          }`}
                        >
                          {a}
                        </button>
                      ))}
                    </div>

                    {/* Order summary */}
                    <div className="mt-4 rounded-lg border border-border/50 bg-background/40 p-3 text-xs text-muted-foreground">
                      <div className="flex justify-between">
                        <span>{t("cryptoPlan")}</span>
                        <span className="font-medium text-foreground">
                          {planLabel(plan)} · {asset}
                        </span>
                      </div>
                      <div className="mt-1 flex justify-between">
                        <span>{isZh ? "原价" : "Regular price"}</span>
                        <span className="line-through opacity-60">${fullPrice} / {t("cryptoMonth")}</span>
                      </div>
                      <div className="mt-1 flex justify-between">
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                          {isZh ? "加密折扣价 (−20%)" : "Crypto price (−20%)"}
                        </span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          ${cryptoPrice} / {t("cryptoMonth")}
                        </span>
                      </div>
                      <div className="mt-1 flex justify-between">
                        <span>{t("cryptoNetwork")}</span>
                        <span className="font-medium text-foreground">Tron · TRC20</span>
                      </div>
                    </div>

                    <Button
                      disabled={loadingOrder}
                      onClick={startOrder}
                      data-testid="button-create-order"
                      className="mt-5 h-10 w-full gap-2 bg-gradient-primary text-sm font-semibold text-primary-foreground shadow-glow"
                    >
                      {loadingOrder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {t("cryptoCreateOrder")}
                    </Button>
                  </>
                )}

                {order && (
                  <div className="mt-5 space-y-3">
                    {order.status === "pending" && (
                      <div className="flex items-center justify-center gap-2 rounded-lg border border-border/50 bg-background/40 px-3 py-2 text-xs">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                        <span className="text-muted-foreground">{t("cryptoWaiting")}</span>
                        <span className="font-mono text-foreground">
                          {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
                        </span>
                      </div>
                    )}
                    {order.status === "paid" && (
                      <div className="flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>{t("cryptoPaid")}</span>
                      </div>
                    )}
                    {order.status === "expired" && (
                      <div className="flex items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>{t("cryptoExpired")}</span>
                      </div>
                    )}

                    <div className="flex justify-center">
                      <div className="rounded-lg border border-border/60 bg-white p-2">
                        <img
                          src={qrUrl(qrPayload)}
                          alt="Payment QR"
                          className="h-[180px] w-[180px]"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            {t("cryptoAmount")}
                          </span>
                          <CopyButton value={String(order.expected_amount)} label={t("copy")} />
                        </div>
                        <div className="mt-1 font-mono text-base font-semibold text-foreground">
                          {order.expected_amount.toFixed(6)} {order.asset}
                        </div>
                        <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                          {t("cryptoExactAmountHint")}
                        </p>
                      </div>

                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            {t("cryptoAddress")}
                          </span>
                          <CopyButton value={order.address} label={t("copy")} />
                        </div>
                        <div className="mt-1 break-all font-mono text-xs text-foreground">
                          {order.address}
                        </div>
                      </div>
                    </div>

                    {order.tx_hash && order.explorer_url && (
                      <a
                        href={order.explorer_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                      >
                        {t("cryptoViewTx")} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}

                    <p className="text-center text-[10px] text-muted-foreground">
                      {isZh
                        ? "请勿从交易所内部账户直接转出（部分交易所会扣手续费导致金额不匹配）。"
                        : "Avoid sending from exchange internal balances — fees can change the amount and break matching."}
                    </p>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
