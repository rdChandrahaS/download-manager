import type { FeaturePlugin } from "./types";
import { ServiceStatusPlugin } from "./ServiceStatusPlugin";

/**
 * Central Frontend Feature Plugin Registry.
 * Add any new `.tsx` feature plugin here in 1 line — Toolbar & Modal mounting happen automatically.
 */
export const FEATURE_PLUGINS: FeaturePlugin[] = [
  ServiceStatusPlugin,
];
