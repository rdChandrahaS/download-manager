export type DownloadStatus = "QUEUED" | "DOWNLOADING" | "PAUSED" | "COMPLETED" | "FAILED";

export type CategoryKey =
  | "all"
  | "downloading"
  | "queued"
  | "unfinished"
  | "completed"
  | "video"
  | "audio"
  | "compressed"
  | "programs"
  | "documents"
  | "images";

export interface TaskSummary {
  id: number;
  url: string;
  filepath: string;
  total_size: number | null;
  downloaded_bytes: number;
  supports_range: boolean;
  etag: string | null;
  referer: string | null;
  status: DownloadStatus;
}

export interface SegmentSnapshot {
  id: number;
  start: number;
  current: number;
  end: number;
  state: "pending" | "connecting" | "downloading" | "done";
}

export interface TaskProgress {
  download_id: number;
  filepath: string;
  status: DownloadStatus;
  downloaded_bytes: number;
  total_size: number | null;
  speed_bps: number;
  eta_secs: number | null;
  streaming_conns: number;
  connecting_conns: number;
  max_conns: number;
  segments: SegmentSnapshot[];
}

export interface ServiceHealth {
  daemon: boolean;
  extractor: boolean;
}

export interface QueueState {
  running: boolean;
  queued_count: number;
  active_count: number;
  config: {
    max_concurrent: number;
    start_time: string | null;
    stop_time: string | null;
    power_action: "none" | "suspend" | "power_off";
  };
}

export interface GrabbedFile {
  url: string;
  filename: string;
  ext: string;
}
