import { apiRequest } from './http';

export interface SystemStatusDto {
  ok: boolean;
  app_name: string;
  media_dir: string;
  media_dir_exists: boolean;
  data_dir: string;
  data_dir_exists: boolean;
  ffmpeg_available: boolean;
  ffmpeg_path: string | null;
  celery_available: boolean;
  redis_package_available: boolean;
  redis_url: string;
  redis_reachable: boolean;
  celery_broker_url: string;
  celery_result_backend: string;
  max_upload_mb: number;
}

export function getSystemStatusApi(): Promise<SystemStatusDto> {
  return apiRequest('/api/system/status');
}
