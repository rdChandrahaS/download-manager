pub mod downloads;
pub mod media;
pub mod queue;
pub mod system;

use crate::di::ServiceRegistry;
use std::sync::Arc;

/// Central Dependency Injection composition root for all `dm-core` microservice RPC handlers.
/// Add any new `.rs` feature handler here in a single line.
pub fn build_default_registry() -> ServiceRegistry {
    let mut reg = ServiceRegistry::new();

    // System & discovery microservice handlers
    reg.register(Arc::new(system::PingHandler));
    reg.register(Arc::new(system::CapabilitiesHandler));

    // Download lifecycle microservice handlers
    reg.register(Arc::new(downloads::AddDownloadHandler));
    reg.register(Arc::new(downloads::AddMuxedHandler));
    reg.register(Arc::new(downloads::AddHlsHandler));
    reg.register(Arc::new(downloads::RefreshUrlHandler));
    reg.register(Arc::new(downloads::PauseHandler));
    reg.register(Arc::new(downloads::ResumeHandler));
    reg.register(Arc::new(downloads::SetLimitHandler));
    reg.register(Arc::new(downloads::ListHandler));
    reg.register(Arc::new(downloads::RemoveHandler));

    // Batch & Queue scheduler microservice handlers
    reg.register(Arc::new(queue::AddBatchHandler));
    reg.register(Arc::new(queue::GetQueueStatusHandler));
    reg.register(Arc::new(queue::SetQueueConfigHandler));
    reg.register(Arc::new(queue::StartQueueHandler));
    reg.register(Arc::new(queue::StopQueueHandler));

    // Media resolution & Site Grabber microservice handlers
    reg.register(Arc::new(media::ResolveMediaHandler));
    reg.register(Arc::new(media::SiteGrabHandler));

    reg
}
