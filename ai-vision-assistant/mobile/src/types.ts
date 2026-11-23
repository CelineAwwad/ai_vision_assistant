export type Detection = { label: string; confidence?: number };
export type Frame = {
  id: number; observed_at: string; scene_description?: string | null;
  ocr?: { text: string }[]; objects_detected?: Detection[];
};
export type Analysis = {
  id?: number | null; filename: string; status: 'processed' | 'skipped' | 'partial' | 'error';
  storage_status: 'saved' | 'not_saved' | 'error';
  objects: Detection[]; text: { text: string; confidence?: number }[];
  scene_description?: string | null; scene_status?: string;
  quality?: { reasons?: string[] } | null;
  errors: { stage: string; message: string; type?: string }[];
};
export type Settings = { server: string; autoSpeak: boolean; rate: number; language: string };
export type SearchMode = 'recent' | 'meaning' | 'object' | 'text' | 'time';
