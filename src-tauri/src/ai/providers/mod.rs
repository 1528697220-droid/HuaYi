use std::sync::Arc;

use super::AIProvider;

pub mod agnes;
pub mod dreamina;
pub mod huiqu;
pub mod libtv;
pub mod runninghub;

pub use agnes::AgnesProvider;
pub use dreamina::DreaminaProvider;
pub use huiqu::HuiquProvider;
pub use libtv::LibtvProvider;
pub use runninghub::RunningHubProvider;

pub fn build_default_providers() -> Vec<Arc<dyn AIProvider>> {
    vec![
        Arc::new(AgnesProvider::new()),
        Arc::new(DreaminaProvider::new()),
        Arc::new(HuiquProvider::new()),
        Arc::new(LibtvProvider::new()),
        Arc::new(RunningHubProvider::new()),
    ]
}
