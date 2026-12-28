import { useEffect, useState } from "react";
import { Cpu, RefreshCw, X } from "lucide-react";
import type { FeaturePlugin, FeaturePluginContext } from "./types";

interface HandlerInfo {
  method: string;
  description: string;
}

interface CapabilitiesPayload {
  type?: string;
  data?: {
    service: string;
    version: string;
    protocol: string;
    handler_count: number;
    handlers: HandlerInfo[];
  };
}

function ServiceStatusModal({ ctx }: { ctx: FeaturePluginContext }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<CapabilitiesPayload["data"] | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await ctx.gateway.call<CapabilitiesPayload>("capabilities");
      setInfo(res.data ?? null);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="modal-backdrop" onClick={ctx.close}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-group">
            <Cpu size={17} className="accent-icon" />
            <h3>Microservices &amp; Protobuf Gateway</h3>
          </div>
          <button type="button" className="btn icon-only" onClick={ctx.close}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-body" style={{ maxHeight: 420, overflowY: "auto" }}>
          {loading ? (
            <div className="inspector-empty">Querying microservice registry over Protobuf v3...</div>
          ) : error ? (
            <div className="inspector-empty" style={{ color: "var(--danger)" }}>
              {error}
            </div>
          ) : info ? (
            <>
              <div className="setup-row">
                <div>
                  <strong>
                    {info.service} v{info.version}
                  </strong>
                  <div className="inspector-sub">Transport: {info.protocol}</div>
                </div>
                <span className="pill pill-completed">{info.handler_count} Handlers Registered</span>
              </div>

              <div className="settings-group-title" style={{ marginTop: 10 }}>
                Registered DI RPC Handlers (dm-core/src/handlers/):
              </div>
              <div className="grab-list" style={{ maxHeight: 250, overflowY: "auto" }}>
                {info.handlers.map((h) => (
                  <div key={h.method} className="setup-row">
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {h.method}
                    </span>
                    <span className="inspector-sub">{h.description}</span>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={load}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button type="button" className="btn primary" onClick={ctx.close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export const ServiceStatusPlugin: FeaturePlugin = {
  id: "service-status",
  label: "Services",
  tooltip: "Inspect live microservices, Protobuf v3 transport & registered DI handlers",
  slot: "brand",
  icon: Cpu,
  renderModal: (ctx) => <ServiceStatusModal ctx={ctx} />,
};
