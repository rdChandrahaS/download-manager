import { createContext, useContext, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { defaultMediaService, type IMediaService } from "../services/mediaService";

/**
 * Generic Protobuf-backed microservice RPC gateway.
 * Allows any UI feature plugin (.tsx) to call any backend Rust RpcHandler (.rs)
 * without adding new Tauri commands in src-tauri/src/lib.rs.
 */
export interface IMicroserviceGateway {
  call<T = Record<string, unknown>>(
    method: string,
    payload?: Record<string, unknown>
  ): Promise<T>;
}

export class TauriProtoGateway implements IMicroserviceGateway {
  async call<T = Record<string, unknown>>(
    method: string,
    payload: Record<string, unknown> = {}
  ): Promise<T> {
    return invoke<T>("call_service", { method, payload });
  }
}

export interface ServiceContainer {
  gateway: IMicroserviceGateway;
  media: IMediaService;
}

export const defaultServiceContainer: ServiceContainer = {
  gateway: new TauriProtoGateway(),
  media: defaultMediaService,
};

const ServiceContext = createContext<ServiceContainer>(defaultServiceContainer);

export function ServiceProvider({
  container = defaultServiceContainer,
  children,
}: {
  container?: ServiceContainer;
  children: ReactNode;
}) {
  return <ServiceContext.Provider value={container}>{children}</ServiceContext.Provider>;
}

export function useServices(): ServiceContainer {
  return useContext(ServiceContext);
}
