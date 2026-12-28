# Microservice, Protobuf v3 & Dependency Injection Architecture

Download Manager is split into decoupled services communicating over binary **Protocol Buffers v3** (with automatic NDJSON compatibility for legacy/browser-bridge clients):

| Service | Tech | Transport | Role |
| :--- | :--- | :--- | :--- |
| **`dm-core`** | Rust (`tokio`, `prost`, `reqwest`, `rusqlite`) | Unix Socket / Windows Named Pipe (**Protobuf v3** + NDJSON sniff) | Multi-connection download engine, HLS/DASH streamer, queue scheduler, SQLite state, DI RPC registry |
| **`dm-extractor`** | Python (`aiohttp`, `yt-dlp`, plugin loader) | HTTP `:17890` | Site-specific media & playlist resolution (`dm-extractor/plugins/*.py`) |
| **`dm-desktop`** | Tauri v2 + React/TypeScript | Binary Protobuf v3 IPC (`proto_ipc.rs`) + generic `call_service` gateway | Desktop UI shell, DI `ServiceContainer`, drop-in `FeaturePlugin` registry |
| **`dm-extension`** | Chromium MV3 | Native Messaging (`dm-bridge`) | Browser download interception & media sniffing |

---

## Protobuf v3 Wire Format (`proto/dm_rpc.proto`)

- **Zero `protoc` build dependency**: Rust services use pure-Rust `prost = "0.13"` derives matching `proto/dm_rpc.proto` 1-to-1.
- **Auto-detect framing**: Any connection starting with magic byte `0x50` (`'P'`) switches to length-prefixed binary Protobuf (`[0x50][u32 BE len][bytes]`). Connections starting with `{` stay compatible with NDJSON (`dm-bridge`, CLI).
- **High-frequency telemetry**: `subscribe` streams strongly-typed binary `TaskProgressProto` frames every 500ms instead of JSON strings.

---

## Adding a New Backend Feature (1 `.rs` file + 1 line)

1. Create `dm-core/src/handlers/my_feature.rs`:
   ```rust
   use crate::di::{AppContext, BoxFuture, RpcHandler};
   use crate::ipc::RpcResponse;
   use anyhow::Result;
   use serde_json::{json, Value};

   pub struct MyFeatureHandler;
   impl RpcHandler for MyFeatureHandler {
       fn method(&self) -> &'static str { "my_feature" }
       fn description(&self) -> &'static str { "My new microservice capability" }
       fn handle<'a>(&'a self, _ctx: &'a AppContext, payload: Value) -> BoxFuture<'a, Result<RpcResponse>> {
           Box::pin(async move {
               Ok(RpcResponse::Data { data: json!({ "echo": payload }) })
           })
       }
   }
   ```
2. Register it in `dm-core/src/handlers/mod.rs` (2 lines: `pub mod my_feature;` + `reg.register(Arc::new(my_feature::MyFeatureHandler));`).

No changes needed in `daemon.rs`, `ipc.rs`, or `dm-desktop/src-tauri/src/lib.rs`!

---

## Adding a New Frontend Feature (1 `.tsx` file + 1 line)

1. Create `dm-desktop/src/features/MyFeaturePlugin.tsx` exporting a `FeaturePlugin` (see `ServiceStatusPlugin.tsx`). Call your new Rust handler directly with:
   ```ts
   const res = await ctx.gateway.call("my_feature", { hello: "world" });
   ```
2. Add 1 line to `FEATURE_PLUGINS` in `dm-desktop/src/features/registry.ts`.

No changes needed in `App.tsx`, `Toolbar.tsx`, or `src-tauri/src/lib.rs`!
