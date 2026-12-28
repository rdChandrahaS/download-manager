import type { ComponentType, ReactNode } from "react";
import type { AppSettings } from "../components/settingsStore";
import type { IMicroserviceGateway } from "../core/serviceContainer";
import type { IMediaService } from "../services/mediaService";

export interface FeaturePluginContext {
  settings: AppSettings;
  gateway: IMicroserviceGateway;
  media: IMediaService;
  notify: (text: string, isError?: boolean) => void;
  refreshList: () => void;
  close: () => void;
}

/**
 * Drop-in frontend feature plugin interface.
 * To add a new UI feature:
 *   1. Create `src/features/MyFeaturePlugin.tsx` exporting a `FeaturePlugin`
 *   2. Add 1 line to `FEATURE_PLUGINS` in `src/features/registry.ts`
 */
export interface FeaturePlugin {
  id: string;
  label: string;
  tooltip: string;
  slot: "toolbar" | "brand";
  icon: ComponentType<{ size?: number }>;
  renderModal: (ctx: FeaturePluginContext) => ReactNode;
}
