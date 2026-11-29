import type { SlotCount } from './classLogic';

export type VideoCell = {
  key: string;
  label: string;
  pinned: boolean;
  canPin: boolean;
  participantId: string | null;
};

export type VideoModel = {
  slots: SlotCount;
  cells: VideoCell[];
  /** Student-video page from the server: the window shows ‹ n/m › when there is more than one. */
  page?: { page: number; pages: number; total: number } | null;
};
